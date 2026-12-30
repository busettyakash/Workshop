import React, { useState, useRef, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router'
import { X, Send, Plus, Maximize2, Check, Square } from 'lucide-react'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { selectChatOpen, setChatOpen } from '../../redux/slices/uiSlice'
import { selectUser } from '../../redux/slices/authSlice'
import { streamChat } from '../../api/chatStream'
import { isRequestCanceled } from '../../hooks/useDebouncedValue'
import ThinkingLoader from '../ui/ThinkingLoader'
import './AiChatDrawer.css'

function OrchestratorMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect x="1.5" y="1.5" width="3" height="3" rx="0.8" fill="#6366f1" />
      <rect x="5.5" y="1.5" width="3" height="3" rx="0.8" fill="#a5b4fc" />
      <rect x="9.5" y="1.5" width="3" height="3" rx="0.8" fill="#6366f1" />
      <rect x="1.5" y="5.5" width="3" height="3" rx="0.8" fill="#a5b4fc" />
      <rect x="5.5" y="5.5" width="3" height="3" rx="0.8" fill="#6366f1" />
      <rect x="9.5" y="5.5" width="3" height="3" rx="0.8" fill="#c7d2fe" />
      <rect x="1.5" y="9.5" width="3" height="3" rx="0.8" fill="#6366f1" />
      <rect x="5.5" y="9.5" width="3" height="3" rx="0.8" fill="#c7d2fe" />
      <rect x="9.5" y="9.5" width="3" height="3" rx="0.8" fill="#6366f1" />
    </svg>
  )
}

const SUGGESTIONS = [
  'Summarize unpaid bills & revenues',
  'Create an invoice for a customer',
  'Show active bill template fields',
  'Record a supplier payment',
  'Check low stock products in inventory'
]

export default function AiChatDrawer() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const location = useLocation()
  const isOpen = useAppSelector(selectChatOpen)
  const user = useAppSelector(selectUser)
  const activeWorkspaceId = sessionStorage.getItem('ws_active_workspace_id') || 'default'
  const authIdentity = `${user?.id || user?.email || 'anon'}::${activeWorkspaceId}`

  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)
  const [conversationId, setConversationId] = useState(() => `drawer_${Date.now()}`)
  const scrollRef = useRef(null)
  const inputRef = useRef(null)
  const activeIdentityRef = useRef(authIdentity)
  const requestSeqRef = useRef(0)
  const abortControllerRef = useRef(null)

  // Reset chat state and invalidate pending completions when authenticated account/workspace changes
  useEffect(() => {
    if (activeIdentityRef.current !== authIdentity) {
      activeIdentityRef.current = authIdentity
      requestSeqRef.current += 1
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      setMessages([])
      setInput('')
      setLoading(false)
      setIsStreaming(false)
      setConversationId(`drawer_${Date.now()}`)
    }
  }, [authIdentity])

  // Auto-scroll on new message
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, loading])

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 150)
    }
  }, [isOpen])

  // Don't show drawer on landing/auth pages or when already on the full chat page
  const isPublicPage = ['/', '/login', '/signup', '/complete-profile', '/forgot-password', '/privacy', '/terms'].includes(location.pathname)
  const isFullChatPage = location.pathname === '/dashboard' && (location.search.includes('chat=true') || location.search.includes('session='))
  if (isPublicPage || isFullChatPage) return null

  const handleSend = async (textToSend) => {
    const text = (textToSend || input).trim()
    if (!text || loading) return

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const userMsg = { id: Date.now(), role: 'user', content: text, time }

    const updated = [...messages, userMsg]
    setMessages(updated)
    if (!textToSend) setInput('')
    setLoading(true)
    setIsStreaming(true)

    const reqSeq = requestSeqRef.current
    const reqIdentity = activeIdentityRef.current
    const startedAt = performance.now()
    const controller = new AbortController()
    abortControllerRef.current = controller

    try {
      const payload = updated.map(m => ({ role: m.role, content: m.content }))
      const aiMsgId = Date.now() + 1
      let streamedMessageAdded = false

      const { content: finalContent } = await streamChat({
        messages: payload,
        conversationId,
        title: text.slice(0, 30),
        signal: controller.signal,
        onDelta: (partialContent) => {
          if (requestSeqRef.current !== reqSeq || activeIdentityRef.current !== reqIdentity) return
          const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1)
          if (!streamedMessageAdded) {
            streamedMessageAdded = true
            setLoading(false)
            setMessages(prev => [...prev, {
              id: aiMsgId,
              role: 'assistant',
              content: partialContent,
              duration: `${elapsedSec}s`,
              time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
            }])
          } else {
            setMessages(prev => prev.map(m => m.id === aiMsgId ? { ...m, content: partialContent, duration: `${elapsedSec}s` } : m))
          }
        }
      })

      if (requestSeqRef.current !== reqSeq || activeIdentityRef.current !== reqIdentity) return

      if (!streamedMessageAdded) {
        const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1)
        const aiMsg = {
          id: aiMsgId,
          role: 'assistant',
          content: finalContent || 'I processed your request.',
          duration: `${elapsedSec}s`,
          time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        }
        setMessages(prev => [...prev, aiMsg])
      }
    } catch (err) {
      if (requestSeqRef.current !== reqSeq || activeIdentityRef.current !== reqIdentity || isRequestCanceled(err)) return
      console.error('[AI Chat Drawer Error]', err)
      const errorMsg = {
        id: Date.now() + 1,
        role: 'assistant',
        content: '⚠️ Sorry, I could not complete this request right now. Please try again.',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
      setMessages(prev => [...prev, errorMsg])
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      if (requestSeqRef.current === reqSeq && activeIdentityRef.current === reqIdentity) {
        setLoading(false)
        setIsStreaming(false)
      }
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleSend()
    } else if (e.key === 'Escape') {
      dispatch(setChatOpen(false))
    }
  }

  const handleNewChat = () => {
    setMessages([])
    setInput('')
    setConversationId(`drawer_${Date.now()}`)
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  const handleOpenFull = () => {
    dispatch(setChatOpen(false))
    navigate('/dashboard?chat=true')
  }

  const renderInlineBold = (text) => {
    if (!text) return ''
    const parts = text.split(/(\*\*[^*]+\*\*)/g)
    let boldCounter = 0
    return parts.map(p => {
      if (p.startsWith('**')) {
        boldCounter += 1
        return <strong key={`bold_${boldCounter}_${p.slice(2, 8)}`} style={{ fontWeight: 700 }}>{p.slice(2, -2)}</strong>
      }
      return p
    })
  }

  const renderMarkdown = (text) => {
    if (!text) return null
    const lines = text.split('\n')
    const elements = []
    let listItems = []
    let inList = false
    let inTable = false
    let rawTableLines = []
    let elementCounter = 0

    const flushList = () => {
      if (listItems.length > 0) {
        elementCounter += 1
        elements.push(
          <ul key={`ul-${elementCounter}`} style={{ margin: '6px 0', paddingLeft: '18px', listStyleType: 'disc' }}>
            {listItems}
          </ul>
        )
        listItems = []
      }
      inList = false
    }

    const flushTable = () => {
      if (rawTableLines.length > 0) {
        const parsedRows = rawTableLines
          .map(line => {
            const parts = line.split('|').map(c => c.trim())
            if (parts.length > 0 && parts[0] === '') parts.shift()
            if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
            return parts
          })
          .filter(row => row.length > 0 && !row.every(c => /^[-:]+$/.test(c)))

        if (parsedRows.length > 0) {
          const headerRow = parsedRows[0]
          const excludedIndices = new Set()
          let colIdx = 0
          for (const col of headerRow) {
            const cleanCol = col.replaceAll('*', '').trim().toLowerCase()
            if (cleanCol === 'id' || cleanCol === 'user_id' || cleanCol === 'uid') {
              excludedIndices.add(colIdx)
            }
            colIdx += 1
          }

          const cleanRows = parsedRows.map(row => row.filter((_, idx) => !excludedIndices.has(idx)))

          if (cleanRows.length > 0) {
            const headers = cleanRows[0]
            const dataRows = cleanRows.slice(1)
            elementCounter += 1

            let headerColCount = 0
            let rowCount = 0

            elements.push(
              <div key={`table-${elementCounter}`} style={{ margin: '10px 0', border: '1px solid #e2e8f0', borderRadius: '8px', overflow: 'hidden', maxWidth: '100%' }}>
                <div className="ws-hscroll-hidden" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        {headers.map(h => {
                          headerColCount += 1
                          return (
                            <th key={`th-${headerColCount}-${h}`} style={{ padding: '8px 10px', fontWeight: 650, color: '#0f172a', whiteSpace: 'nowrap' }}>
                              {renderInlineBold(h)}
                            </th>
                          )
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {dataRows.map(row => {
                        rowCount += 1
                        const rowSignature = `r_${rowCount}_${row[0] || ''}`
                        const paddedRow = row.length < headers.length
                          ? [...row, ...new Array(headers.length - row.length).fill('—')]
                          : row
                        let cellCount = 0
                        return (
                          <tr key={rowSignature} style={{ borderBottom: rowCount === dataRows.length ? 'none' : '1px solid #f1f5f9', background: rowCount % 2 === 0 ? '#fafafa' : '#ffffff' }}>
                            {paddedRow.map(cell => {
                              cellCount += 1
                              return (
                                <td key={`cell-${rowSignature}-${cellCount}`} style={{ padding: '7px 10px', color: '#334155', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                                  {renderInlineBold(cell)}
                                </td>
                              )
                            })}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          }
        }
        rawTableLines = []
      }
      inTable = false
    }

    let lineCounter = 0
    for (const line of lines) {
      lineCounter += 1
      const trimmed = line.trim()
      if (trimmed.startsWith('|')) {
        if (inList) flushList()
        inTable = true
        rawTableLines.push(trimmed)
        continue
      } else if (inTable) {
        flushTable()
      }

      if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
        inList = true
        listItems.push(
          <li key={`li-${lineCounter}`} style={{ fontSize: '0.84rem', color: '#374151', margin: '3px 0', lineHeight: 1.45 }}>
            {renderInlineBold(trimmed.slice(2))}
          </li>
        )
        continue
      } else if (inList) {
        flushList()
      }

      if (trimmed.startsWith('# ')) {
        elements.push(<h1 key={`h1-${lineCounter}`} style={{ fontSize: '1.15rem', fontWeight: 700, margin: '10px 0 6px', color: '#111827' }}>{trimmed.slice(2)}</h1>)
      } else if (trimmed.startsWith('## ')) {
        elements.push(<h2 key={`h2-${lineCounter}`} style={{ fontSize: '1.05rem', fontWeight: 600, margin: '8px 0 4px', color: '#111827' }}>{trimmed.slice(3)}</h2>)
      } else if (trimmed.startsWith('### ')) {
        elements.push(<h3 key={`h3-${lineCounter}`} style={{ fontSize: '0.92rem', fontWeight: 600, margin: '8px 0 4px', color: '#111827' }}>{trimmed.slice(4)}</h3>)
      } else if (trimmed.startsWith('> ')) {
        elements.push(
          <blockquote key={`bq-${lineCounter}`} style={{ borderLeft: '3px solid #e2e8f0', paddingLeft: '10px', color: '#64748b', margin: '8px 0', fontStyle: 'italic' }}>
            {renderInlineBold(trimmed.slice(2))}
          </blockquote>
        )
      } else if (trimmed === '') {
        elements.push(<div key={`sp-${lineCounter}`} style={{ height: '6px' }} />)
      } else {
        elements.push(
          <div key={`div-${lineCounter}`} style={{ margin: '3px 0', fontSize: '0.84rem', color: '#334155', lineHeight: 1.5 }}>
            {renderInlineBold(line)}
          </div>
        )
      }
    }

    if (inList) flushList()
    if (inTable) flushTable()
    return elements
  }

  return (
    <>
      {/* ── Backdrop Click to Close ── */}
      <div 
        className={`ws-ai-drawer-backdrop ${isOpen ? 'open' : ''}`}
        onClick={() => dispatch(setChatOpen(false))}
        aria-hidden="true"
      />

      {/* ── Sliding AI Drawer Panel ── */}
      <div className={`ws-ai-drawer ${isOpen ? 'open' : ''}`}>
        {/* Header */}
        <div className="ws-ai-drawer-header">
          <div className="ws-ai-drawer-header-left">
            <OrchestratorMark />
            <div className="ws-ai-drawer-title">Workshop AI</div>
          </div>

          <div className="ws-ai-drawer-header-actions">
            <button
              type="button"
              className="ws-ai-action-btn"
              onClick={handleNewChat}
              title="Start New Chat"
            >
              <Plus size={15} />
            </button>
            <button
              type="button"
              className="ws-ai-action-btn"
              onClick={handleOpenFull}
              title="Open Full Page View"
            >
              <Maximize2 size={14} />
            </button>
            <button
              type="button"
              className="ws-ai-action-btn"
              onClick={() => dispatch(setChatOpen(false))}
              title="Close Assistant"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Message Body */}
        <div className="ws-ai-drawer-messages" ref={scrollRef}>
          {messages.length === 0 ? (
            <div className="ws-ai-empty-state">
              <div className="ws-ai-empty-title">How can I help?</div>
              <div className="ws-ai-empty-subtitle">
                Ask about invoices, inventory, quotations, customers, or reports.
              </div>

              <div className="ws-ai-suggestions-list">
                {SUGGESTIONS.map((sug) => (
                  <button
                    key={sug}
                    type="button"
                    className="ws-ai-suggestion-chip"
                    onClick={() => handleSend(sug)}
                  >
                    <span>{sug}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              m.role === 'user' ? (
                <div key={m.id} className="ws-ai-msg user">
                  <div className="ws-ai-msg-pill">{m.content}</div>
                </div>
              ) : (
                <div key={m.id} className="ws-ai-msg assistant">
                  <div className="ws-ai-meta-row">
                    <OrchestratorMark />
                    <span className="ws-ai-meta-name">Workshop AI</span>
                    <span className="ws-ai-meta-time">{m.time}</span>
                  </div>
                  {m.duration && (
                    <div className="ws-ai-trace-row">
                      <Check size={12} strokeWidth={2.4} className="ws-ai-trace-check" aria-hidden="true" />
                      <span>Completed · {m.duration}</span>
                    </div>
                  )}
                  <div className="ws-ai-assistant-body">
                    {renderMarkdown(m.content)}
                  </div>
                </div>
              )
            ))
          )}

          {loading && (
            <div className="ws-ai-msg assistant">
              <div className="ws-ai-meta-row">
                <OrchestratorMark />
                <span className="ws-ai-meta-name">Workshop AI</span>
                <span className="ws-ai-meta-time">Now</span>
              </div>
              <ThinkingLoader size="sm" variant="plain" loop />
            </div>
          )}
        </div>

        {/* Input Bar */}
        <div className="ws-ai-drawer-footer">
          {isStreaming ? (
            <div className="ws-ai-stop-wrap">
              <button
                type="button"
                className="ws-ai-stop-btn"
                onClick={() => {
                  requestSeqRef.current += 1
                  const activeController = abortControllerRef.current
                  abortControllerRef.current = null
                  activeController?.abort()
                  setLoading(false)
                  setIsStreaming(false)
                }}
              >
                <Square size={10} fill="currentColor" aria-hidden="true" />
                <span>Stop</span>
              </button>
            </div>
          ) : (
            <div className="ws-ai-input-wrap">
              <textarea
                ref={inputRef}
                className="ws-ai-textarea"
                placeholder="Ask Workshop AI anything..."
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
              />
              <button
                type="button"
                className="ws-ai-send-btn"
                disabled={!input.trim()}
                onClick={() => handleSend()}
                title="Send message"
              >
                <Send size={13} />
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
