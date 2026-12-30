import React, { useEffect, useState, useRef } from 'react'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import api from '../../api/client'
import { streamChat } from '../../api/chatStream'
import { useAuth } from '../../hooks/useAuth'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { addToast, setActiveNav, selectSidebarOpen } from '../../redux/slices/uiSlice'
import { useLocation, useNavigate, Link } from 'react-router'
import { ArrowUp, Plus, Star, Clock, Trash2, MoreVertical, GraduationCap, Copy, Check, Volume2, ThumbsUp, ThumbsDown, RefreshCw } from 'lucide-react'
import { getRandomString } from '../../utils/cryptoUtils'
import { hasModulePermission, getFirstAccessibleRoute } from '../../utils/permissionUtils'
import WelcomeModal from '../../components/ui/WelcomeModal'
import LogoLoader from '../../components/ui/LogoLoader'
import ThinkingLoader from '../../components/ui/ThinkingLoader'
import './Dashboard.css'

const cleanChatTitle = (title) => {
  if (!title) return 'Untitled chat'
  return title.replace(/^[^\w\s]+/, '').trim() || title
}

// One glossy icon per weekday (0 = Sunday). The shape and colour change daily,
// but the shadow and gloss treatment stay the same.
const DAILY_ICON_THEMES = [
  { stops: ['#fff9c4', '#fde047', '#f59e0b', '#b45309'], shadow: '#78350f', stroke: '#b45309', highlight: '#fffde7' }, // Sunday: gold
  { stops: ['#dbeafe', '#60a5fa', '#3b82f6', '#1d4ed8'], shadow: '#1e3a8a', stroke: '#1d4ed8', highlight: '#eff6ff' }, // Monday: blue
  { stops: ['#dcfce7', '#86efac', '#22c55e', '#15803d'], shadow: '#14532d', stroke: '#166534', highlight: '#f0fdf4' }, // Tuesday: green
  { stops: ['#fff59d', '#ffc233', '#ff8a1f', '#f25c05'], shadow: '#b83c06', stroke: '#d94e07', highlight: '#fffde7' }, // Wednesday: orange
  { stops: ['#f3e8ff', '#d8b4fe', '#a855f7', '#7e22ce'], shadow: '#581c87', stroke: '#7e22ce', highlight: '#faf5ff' }, // Thursday: purple
  { stops: ['#fce7f3', '#f9a8d4', '#ec4899', '#be185d'], shadow: '#831843', stroke: '#be185d', highlight: '#fdf2f8' }, // Friday: pink
  { stops: ['#ccfbf1', '#5eead4', '#14b8a6', '#0f766e'], shadow: '#134e4a', stroke: '#0f766e', highlight: '#f0fdfa' }, // Saturday: teal
]

const NEW_YEAR_THEME = { stops: ['#fef9c3', '#fde047', '#f43f5e', '#be123c'], shadow: '#7f1d1d', stroke: '#be123c', highlight: '#fffbeb' }
const NEW_YEAR_ICON_PATHS = [
  // Party popper with confetti
  'M3 21 8.2 9.4l6.4 6.4L3 21z',
  'M14.2 1.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z',
  'M18.6 4.2a1 1 0 1 0 0 2a1 1 0 1 0 0-2z',
  'M20.4 8.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z',
  'M10.2 3.2a1 1 0 1 0 0 2a1 1 0 1 0 0-2z',
  'M21.4 13.6a1 1 0 1 0 0 2a1 1 0 1 0 0-2z',
]

const DAILY_ICON_PATHS = [
  // Sunday: sun
  [
    'M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10z',
    'M12 1.1a1.25 1.25 0 1 0 0 2.5a1.25 1.25 0 1 0 0-2.5z',
    'M12 20.4a1.25 1.25 0 1 0 0 2.5a1.25 1.25 0 1 0 0-2.5z',
    'M1.1 12a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0z',
    'M20.4 12a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0z',
    'M4.9 3.65a1.25 1.25 0 1 0 0 2.5a1.25 1.25 0 1 0 0-2.5z',
    'M19.1 3.65a1.25 1.25 0 1 0 0 2.5a1.25 1.25 0 1 0 0-2.5z',
    'M4.9 17.85a1.25 1.25 0 1 0 0 2.5a1.25 1.25 0 1 0 0-2.5z',
    'M19.1 17.85a1.25 1.25 0 1 0 0 2.5a1.25 1.25 0 1 0 0-2.5z',
  ],
  // Monday: coffee cup
  [
    'M4.5 9h11v6.5a4 4 0 0 1-4 4h-3a4 4 0 0 1-4-4V9zm11 1.2h1.8a2.3 2.3 0 0 1 0 4.6h-1.8v-1.8h1.6a.5.5 0 0 0 0-1h-1.6v-1.8z',
    'M7 3.5c.9.8.9 1.8 0 2.6-.7.7-.7 1.4-.2 2.2l-1.1.7c-.8-1.2-.7-2.5.3-3.5.5-.5.5-.9 0-1.4l1-1.1z',
    'M10.5 3.5c.9.8.9 1.8 0 2.6-.7.7-.7 1.4-.2 2.2l-1.1.7c-.8-1.2-.7-2.5.3-3.5.5-.5.5-.9 0-1.4l1-1.1z',
  ],
  // Tuesday: leaf
  [
    'M5 19C5 11 11 5 19 5c0 8-6 14-14 14z',
    'M4 20.8l1.4-1.4 1 1-1.4 1.4a.7.7 0 0 1-1-1z',
  ],
  // Wednesday: bolt
  [
    'M13.4 1.9 4.4 13.3c-.5.6-.1 1.5.7 1.5h4.5l-1.2 6.8c-.2 1 1.1 1.5 1.7.7l9-11.7c.5-.6.1-1.5-.7-1.5h-4.6l1.2-6.5c.2-1-1.1-1.5-1.6-.7z',
  ],
  // Thursday: star
  [
    'M12 2.2l3 6.1 6.8.9-4.9 4.7 1.2 6.7L12 17.4l-6.1 3.2 1.2-6.7L2.2 9.2l6.8-.9L12 2.2z',
  ],
  // Friday: heart
  [
    'M12 21l-1.4-1.3C5.4 14.9 2 11.8 2 8.1 2 5.1 4.4 2.8 7.4 2.8c1.7 0 3.4.8 4.6 2.1 1.2-1.3 2.9-2.1 4.6-2.1 3 0 5.4 2.3 5.4 5.3 0 3.7-3.4 6.8-8.6 11.6L12 21z',
  ],
  // Saturday: crown
  [
    'M3 18.5 1.8 8.2l5.2 3.6L12 4.2l5 7.6 5.2-3.6L21 18.5H3z',
  ],
]

function DailyIcon({ dayIndex = 0, isNewYear = false }) {
  const paths = isNewYear ? NEW_YEAR_ICON_PATHS : (DAILY_ICON_PATHS[dayIndex] || DAILY_ICON_PATHS[3])
  const theme = isNewYear ? NEW_YEAR_THEME : (DAILY_ICON_THEMES[dayIndex] || DAILY_ICON_THEMES[3])
  return (
    <svg width="32" height="32" viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id="ws-daily-icon-main" x1="7" y1="2" x2="17" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={theme.stops[0]} />
          <stop offset="0.32" stopColor={theme.stops[1]} />
          <stop offset="0.72" stopColor={theme.stops[2]} />
          <stop offset="1" stopColor={theme.stops[3]} />
        </linearGradient>
        <radialGradient id="ws-daily-icon-gloss" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(8.6 8) rotate(-28) scale(5.4 7)">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.85" />
          <stop offset="0.55" stopColor="#ffffff" stopOpacity="0.22" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <clipPath id="ws-daily-icon-clip">
          {paths.map((d) => <path key={`clip-${d}`} d={d} />)}
        </clipPath>
      </defs>
      <g transform="translate(0.75 0.85)" fill={theme.shadow} stroke={theme.shadow} strokeWidth="0.8" strokeLinejoin="round">
        {paths.map((d) => <path key={`shadow-${d}`} d={d} />)}
      </g>
      <g fill="url(#ws-daily-icon-main)" stroke={theme.stroke} strokeWidth="0.55" strokeLinejoin="round">
        {paths.map((d) => <path key={`main-${d}`} d={d} />)}
      </g>
      <g clipPath="url(#ws-daily-icon-clip)">
        <ellipse cx="8.6" cy="8" rx="5.4" ry="7" transform="rotate(-28 8.6 8)" fill="url(#ws-daily-icon-gloss)" />
        <path d="M7 8.2c1.4-2 3.2-3.5 5.3-4.2" stroke={theme.highlight} strokeOpacity="0.55" strokeWidth="1.1" strokeLinecap="round" fill="none" />
      </g>
    </svg>
  )
}

export default function Dashboard() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const location = useLocation()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const { user } = useAuth()

  const [view, setView] = useState('home')

  // ── Permission state ──
  const canAccessDashboard = hasModulePermission('dashboard')
  const canAccessNotes = hasModulePermission('notes')
  const canAccessEmails = hasModulePermission('emails')
  const canAccessChats = hasModulePermission('chats')

  // ── If user does not have permission for Dashboard, redirect to first allowed route ──
  useEffect(() => {
    if (!canAccessDashboard) {
      const searchParams = new URLSearchParams(location.search)
      const isChatMode = searchParams.get('chat') || searchParams.get('session')
      // If user has chat permission and is in chat mode, allow chat view
      if (isChatMode && canAccessChats) {
        return
      }
      const activeRole = sessionStorage.getItem('ws_active_role') || 'Member'
      const perms = JSON.parse(sessionStorage.getItem('ws_active_permissions') || 'null')
      const targetRoute = getFirstAccessibleRoute(perms, activeRole)
      if (targetRoute && targetRoute !== '/dashboard') {
        navigate(targetRoute, { replace: true })
      }
    }
  }, [location.search, navigate, canAccessDashboard, canAccessChats])

  // ── Chat State ──
  const [messages, setMessages] = useState([])
  const [copiedMsgKey, setCopiedMsgKey] = useState(null)
  const [speakingMsgKey, setSpeakingMsgKey] = useState(null)
  const [msgFeedback, setMsgFeedback] = useState({})
  const [inputText, setInputText] = useState('')
  const [homeInputText, setHomeInputText] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)
  const [sessionLoading, setSessionLoading] = useState(false)
  const [currentSessionId, setCurrentSessionId] = useState(null)
  const [conversationId, setConversationId] = useState(() => `conv_${Date.now()}_${getRandomString(6)}`)
  const [chatTitle, setChatTitle] = useState('Untitled chat')
  const [sessions, setSessions] = useState([])
  const [showHistory, setShowHistory] = useState(false)
  const [showMoreOptions, setShowMoreOptions] = useState(false)
  const [favorited, setFavorited] = useState(false)

  // ── Home section data ──
  const [recentNotes, setRecentNotes] = useState([])
  const [recentEmails, setRecentEmails] = useState([])
  const [totalNotesCount, setTotalNotesCount] = useState(0)
  const [totalEmailsCount, setTotalEmailsCount] = useState(0)
  const [notesLoading, setNotesLoading] = useState(true)
  const [emailsLoading, setEmailsLoading] = useState(true)

  const messagesEndRef = useRef(null)
  const chatScrollRef = useRef(null)
  const textareaRef = useRef(null)

  // ── Time-aware greeting ──
  const getDailyHeader = () => {
    const weekdays = [
      { day: 'Happy Sunday' },
      { day: 'Happy Monday' },
      { day: 'Happy Tuesday' },
      { day: 'Happy Wednesday' },
      { day: 'Happy Thursday' },
      { day: 'Happy Friday' },
      { day: 'Happy Saturday' },
    ]
    const businessQuotes = [
      'Revenue is vanity, profit is sanity, cash flow is reality.',
      'Small daily improvements in stock and billing add up to strong margins.',
      'The best time to follow up on a pending invoice is today.',
      'Know your cost per unit before you quote a single price.',
      'Happy customers come back; organized ledgers keep you profitable.',
      'Discipline in inventory tracking turns tight margins into steady growth.',
      'Fast, accurate quotes win more deals than low prices alone.',
      'Every rupee collected on time fuels your next restock.',
      'Great businesses are built on clear numbers and consistent follow-ups.',
      'Track what sells fastest — double down on your highest-margin items.',
      'Simple billing workflows give your team more time with customers.',
      'Protect your margins by reviewing supplier prices before every reorder.',
      'Consistency beats intensity — reconcile a little every single day.',
      'A well-managed ledger removes guesswork from every business decision.',
    ]
    const now = new Date()
    const startOfYear = new Date(now.getFullYear(), 0, 0)
    const dayOfYear = Math.floor((now - startOfYear) / 86400000)
    const dayIndex = now.getDay()
    const weekday = weekdays[dayIndex] || weekdays[1]
    const quote = businessQuotes[dayOfYear % businessQuotes.length]
    const isNewYear = now.getMonth() === 0 && now.getDate() === 1
    return { day: isNewYear ? 'Happy New Year' : weekday.day, quote, dayIndex, isNewYear }
  }
  const dailyHeader = getDailyHeader()

  // ── User display name (First Name + Last Name) ──
  const userFirstName = user?.firstName || user?.first_name || ''
  const userLastName = user?.lastName || user?.last_name || ''
  const userEmail = user?.email || ''
  const emailPrefix = userEmail ? userEmail.split('@')[0] : ''
  const fallbackName = emailPrefix ? emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1) : 'there'
  const userFullName = [userFirstName, userLastName].filter(Boolean).join(' ') || fallbackName

  // Fetch recent sessions + home data on mount
  useEffect(() => {
    dispatch(setActiveNav('Home'))
    if (hasModulePermission('chats')) {
      fetchSessions()
    }
    if (hasModulePermission('notes')) {
      fetchRecentNotes()
    } else {
      setNotesLoading(false)
    }
    if (hasModulePermission('emails')) {
      fetchRecentEmails()
    } else {
      setEmailsLoading(false)
    }
  }, [dispatch])

  // Scroll to bottom when new messages arrive (container-only so page never double-scrolls)
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTo({
        top: chatScrollRef.current.scrollHeight,
        behavior: 'smooth',
      })
    }
  }, [messages, isLoading])

  // Prevent outer document double-scrollbar while in full-screen chat view
  useEffect(() => {
    if (view !== 'chat') return undefined
    const prevHtmlOverflow = document.documentElement.style.overflow
    const prevBodyOverflow = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    window.scrollTo(0, 0)
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow
      document.body.style.overflow = prevBodyOverflow
    }
  }, [view])

  // Listen to URL changes to switch views
  useEffect(() => {
    const searchParams = new URLSearchParams(location.search)
    const sessionId = searchParams.get('session')
    const chatActive = searchParams.get('chat')
    const isNew = searchParams.get('new')

    if (sessionId) {
      fetchSessionById(sessionId)
    } else if (chatActive) {
      setView('chat')
      if (isNew) {
        const freshConvId = `conv_${Date.now()}_${getRandomString(6)}`
        setMessages([])
        setInputText('')
        setCurrentSessionId(null)
        setConversationId(freshConvId)
        setChatTitle('Untitled chat')
        setFavorited(false)
      }
    } else {
      setView('home')
      // Clean slate for Home view
      setMessages([])
      setCurrentSessionId(null)
      setConversationId(`conv_${Date.now()}_${getRandomString(6)}`)
      setChatTitle('Untitled chat')
    }
  }, [location.search])

  const fetchSessions = async () => {
    try {
      const res = await api.get('/chat/sessions')
      setSessions(res.data || [])
    } catch (err) {
      console.error('Failed to fetch sessions', err)
    }
  }

  useEffect(() => {
    const handleChatsUpdated = async (e) => {
      try {
        const res = await api.get('/chat/sessions')
        const latestSessions = res.data || []
        setSessions(latestSessions)

        const deletedId = e?.detail?.deletedId
        const deletedConvId = e?.detail?.deletedConvId

        const currentUrlParam = new URLSearchParams(window.location.search).get('session')
        const isCurrentDeleted =
          (deletedId && (String(deletedId) === String(currentSessionId) || String(deletedId) === String(currentUrlParam))) ||
          (deletedConvId && String(deletedConvId) === String(conversationId)) ||
          (currentSessionId && !latestSessions.some(s => String(s.id) === String(currentSessionId))) ||
          (conversationId && messages.length > 0 && !latestSessions.some(s => String(s.conversation_id) === String(conversationId)))

        if (isCurrentDeleted) {
          setMessages([])
          setInputText('')
          setCurrentSessionId(null)
          setConversationId(`conv_${Date.now()}_${getRandomString(6)}`)
          setChatTitle('Untitled chat')
          setFavorited(false)
          setView('home')
          navigate('/dashboard')
        }
      } catch (err) {
        console.error('Failed to sync sessions', err)
      }
    }
    window.addEventListener('ws-chats-updated', handleChatsUpdated)
    return () => window.removeEventListener('ws-chats-updated', handleChatsUpdated)
  }, [currentSessionId, conversationId, messages.length])

  const fetchRecentNotes = async () => {
    setNotesLoading(true)
    try {
      const res = await api.get('/notes?summary=1')
      const data = res.data?.data || []
      setRecentNotes(data.slice(0, 3))
      setTotalNotesCount(res.data?.total || data.length)
    } catch { /* silent */ } finally {
      setNotesLoading(false)
    }
  }

  const fetchRecentEmails = async () => {
    setEmailsLoading(true)
    try {
      const res = await api.get('/emails?direction=inbox&summary=1')
      const data = res.data?.data || []
      setRecentEmails(data.slice(0, 3))
      setTotalEmailsCount(res.data?.total || data.length)
    } catch { /* silent */ } finally {
      setEmailsLoading(false)
    }
  }

  const fetchSessionById = async (id) => {
    if (!id) return
    const idStr = String(id)

    // If already viewing this session and messages are loaded, just switch view
    if (String(currentSessionId) === idStr && messages.length > 0) {
      setView('chat')
      return
    }

    setSessionLoading(true)
    setView('chat')
    setCurrentSessionId(id)

    // Pre-populate title and conversation_id immediately from existing sessions list if known
    const knownSession = sessions.find(item => String(item.id) === idStr)
    if (knownSession) {
      if (knownSession.title) setChatTitle(knownSession.title)
      if (knownSession.conversation_id) setConversationId(knownSession.conversation_id)
    }

    try {
      const res = await api.get(`/chat/sessions/${id}`)
      const data = res.data || {}
      const rawMsgs = data.messages || []
      const formatted = rawMsgs.map((m, idx) => ({
        ...m,
        id: m.id || (Date.now() + idx),
        time: m.time || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }))
      setMessages(formatted)
      if (data.title) setChatTitle(data.title)
      if (data.conversation_id) setConversationId(data.conversation_id)
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Could not load chat session', type: 'error' }))
    } finally {
      setSessionLoading(false)
    }
  }

  const deleteSession = async (id, e) => {
    if (e) e.stopPropagation()
    try {
      await api.delete(`/chat/sessions/${id}`)
      dispatch(addToast({ message: 'Chat session deleted', type: 'success' }))
      const res = await api.get('/chat/sessions')
      const updated = res.data || []
      setSessions(updated)
      window.dispatchEvent(new CustomEvent('ws-chats-updated', { detail: { deletedId: id } }))
      if (String(currentSessionId) === String(id) || !updated.some(s => String(s.id) === String(currentSessionId))) {
        setMessages([])
        setInputText('')
        setCurrentSessionId(null)
        setConversationId(`conv_${Date.now()}_${getRandomString(6)}`)
        setChatTitle('Untitled chat')
        setFavorited(false)
        setView('home')
        navigate('/dashboard')
      }
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'Failed to delete chat session', type: 'error' }))
    }
  }

  const handleDeleteActiveChat = async () => {
    setShowMoreOptions(false)
    let idToDelete = currentSessionId
    if (!idToDelete && conversationId) {
      const found = sessions.find(s => s.conversation_id === conversationId)
      if (found) idToDelete = found.id
    }
    if (idToDelete) {
      await deleteSession(idToDelete)
    } else {
      setMessages([])
      setInputText('')
      setCurrentSessionId(null)
      setConversationId(`conv_${Date.now()}_${getRandomString(6)}`)
      setChatTitle('Untitled chat')
      setFavorited(false)
      setView('home')
      navigate('/dashboard')
    }
  }

  const handleNewChat = () => {
    const freshConvId = `conv_${Date.now()}_${getRandomString(6)}`
    setMessages([])
    setInputText('')
    setCurrentSessionId(null)
    setConversationId(freshConvId)
    setChatTitle('Untitled chat')
    setFavorited(false)
    return freshConvId
  }

  const handleNewChatClick = () => {
    handleNewChat()
    navigate('/dashboard?chat=true')
  }

  const sendMessage = async (overrideText, customOpts = {}) => {
    const text = (overrideText || inputText).trim()
    if (!text || isLoading || isStreaming) return

    const isNew = Boolean(customOpts.isNewChat)
    const activeConvId = customOpts.conversationId || (isNew ? `conv_${Date.now()}_${getRandomString(6)}` : conversationId)
    let baseMessages = messages
    if (isNew) {
      baseMessages = []
    } else if (customOpts.messages !== undefined) {
      baseMessages = customOpts.messages
    }

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const userMsg = { id: Date.now(), role: 'user', content: text, time }

    const updated = [...baseMessages, userMsg]
    setMessages(updated)
    if (!overrideText) setInputText('')
    setIsLoading(true)
    setIsStreaming(true)

    const trimmedTitle = text.length > 35 ? `${text.slice(0, 35)}…` : text
    let currentTitle = isNew ? trimmedTitle : chatTitle
    if (!isNew && (baseMessages.length === 0 || chatTitle === 'Untitled chat')) {
      currentTitle = trimmedTitle
      setChatTitle(currentTitle)
    }

    if (isNew) {
      setCurrentSessionId(null)
      setConversationId(activeConvId)
      setChatTitle(currentTitle)
      setFavorited(false)
      setView('chat')
    }

    try {
      const payload = updated.map(m => ({ role: m.role, content: m.content }))
      const aiMsgId = Date.now() + 1
      let streamedMessageAdded = false

      const { content: finalContent, cached: isCached } = await streamChat({
        messages: payload,
        conversationId: activeConvId,
        title: currentTitle,
        onDelta: (partialContent) => {
          if (!streamedMessageAdded) {
            streamedMessageAdded = true
            setIsLoading(false)
            setMessages(prev => [...prev, {
              id: aiMsgId,
              role: 'assistant',
              content: partialContent,
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              cached: false
            }])
          } else {
            setMessages(prev => prev.map(m => m.id === aiMsgId ? { ...m, content: partialContent } : m))
          }
        }
      })

      if (!streamedMessageAdded) {
        const aiMsg = {
          id: aiMsgId,
          role: 'assistant',
          content: finalContent,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          cached: isCached
        }
        setMessages(prev => [...prev, aiMsg])
      } else if (isCached) {
        setMessages(prev => prev.map(m => m.id === aiMsgId ? { ...m, cached: true } : m))
      }
      const sRes = await api.get('/chat/sessions')
      const latestSessions = sRes.data || []
      setSessions(latestSessions)
      const matched = latestSessions.find(s => s.conversation_id === activeConvId)
      if (matched) {
        setCurrentSessionId(matched.id)
      }
      window.dispatchEvent(new CustomEvent('ws-chats-updated'))
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: 'AI response failed. Please try again.', type: 'error' }))
    } finally {
      setIsLoading(false)
      setIsStreaming(false)
    }
  }

  const handleHomeSend = async () => {
    const text = homeInputText.trim()
    if (!text) return
    setHomeInputText('')

    const freshConvId = `conv_${Date.now()}_${getRandomString(6)}`
    navigate('/dashboard?chat=true')
    void sendMessage(text, { isNewChat: true, conversationId: freshConvId, messages: [] })
  }

  const handleKey = (e, target) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (target === 'home') {
        handleHomeSend()
      } else {
        sendMessage()
      }
    }
  }

  const renderContent = (text) => {
    const parts = text.split(/(\*\*[^*]+\*\*)/g)
    return parts.map((p, i) =>
      p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p
    )
  }

  const renderInlineBold = (text) => {
    if (!text) return ''
    const parts = text.split(/(\*\*[^*]+\*\*)/g)
    return parts.map((p, i) =>
      p.startsWith('**') ? <strong key={i} style={{ fontWeight: 700 }}>{p.slice(2, -2)}</strong> : p
    )
  }

  const renderMarkdown = (text) => {
    if (!text) return null

    // Normalize lines: join table rows or separate blocks
    const lines = text.split('\n')
    const elements = []
    let listItems = []
    let inList = false
    let inTable = false
    let rawTableLines = []

    const flushList = (key) => {
      if (listItems.length > 0) {
        elements.push(
          <ul key={`ul-${key}`} style={{ margin: '8px 0', paddingLeft: '20px', listStyleType: 'disc' }}>
            {listItems}
          </ul>
        )
        listItems = []
      }
      inList = false
    }

    const flushTable = (key) => {
      if (rawTableLines.length > 0) {
        // Parse all rows without dropping real values when a trailing pipe is missing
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
          // Find indices of internal technical columns to exclude (ID, user_id, etc.)
          const excludedIndices = new Set()
          headerRow.forEach((col, cIdx) => {
            const cleanCol = col.replaceAll('*', '').trim().toLowerCase()
            if (cleanCol === 'id' || cleanCol === 'user_id' || cleanCol === 'uid') {
              excludedIndices.add(cIdx)
            }
          })

          const cleanRows = parsedRows.map(row => row.filter((_, idx) => !excludedIndices.has(idx)))

          if (cleanRows.length > 0) {
            const headers = cleanRows[0]
            const dataRows = cleanRows.slice(1)

            let headerCount = 0
            let rowCount = 0
            elements.push(
              <div key={`table-${key}`} style={{ margin: '12px 0', border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden', maxWidth: '100%', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
                <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        {headers.map(h => {
                          headerCount += 1
                          return (
                            <th key={`th_${headerCount}_${h}`} style={{ padding: '8px 10px', fontWeight: 600, color: '#0f172a', whiteSpace: 'nowrap' }}>
                              {renderInlineBold(h)}
                            </th>
                          )
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {dataRows.map(row => {
                        rowCount += 1
                        const rowKey = `r_${rowCount}_${row[0] || ''}`
                        const paddedRow = row.length < headers.length
                          ? [...row, ...new Array(headers.length - row.length).fill('—')]
                          : row
                        let cellCount = 0
                        return (
                          <tr key={rowKey} style={{ borderBottom: rowCount === dataRows.length ? 'none' : '1px solid #f1f5f9', background: rowCount % 2 === 0 ? '#ffffff' : '#fafafa' }}>
                            {paddedRow.map(cell => {
                              cellCount += 1
                              return (
                                <td key={`cell_${rowKey}_${cellCount}`} style={{ padding: '7px 10px', color: '#334155', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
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

    lines.forEach((line, idx) => {
      const trimmed = line.trim()

      // Handle table rows
      if (trimmed.startsWith('|')) {
        if (inList) flushList(idx)
        inTable = true
        rawTableLines.push(trimmed)
        return
      } else {
        if (inTable) flushTable(idx)
      }

      // Handle lists
      if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
        inList = true
        listItems.push(
          <li key={`li-${idx}`} style={{ fontSize: '0.92rem', color: '#374151', margin: '4px 0', lineHeight: 1.5 }}>
            {renderInlineBold(trimmed.slice(2))}
          </li>
        )
        return
      } else {
        if (inList) flushList(idx)
      }

      // Headers
      if (trimmed.startsWith('# ')) {
        elements.push(<h1 key={idx} style={{ fontSize: '1.28rem', fontWeight: 700, margin: '14px 0 8px', color: '#111827' }}>{trimmed.slice(2)}</h1>)
      } else if (trimmed.startsWith('## ')) {
        elements.push(<h2 key={idx} style={{ fontSize: '1.12rem', fontWeight: 600, margin: '12px 0 6px', color: '#111827' }}>{trimmed.slice(3)}</h2>)
      } else if (trimmed.startsWith('### ')) {
        elements.push(<h3 key={idx} style={{ fontSize: '0.98rem', fontWeight: 600, margin: '10px 0 4px', color: '#111827' }}>{trimmed.slice(4)}</h3>)
      } else if (trimmed.startsWith('> ')) {
        elements.push(
          <blockquote key={idx} style={{ borderLeft: '3px solid #e5e7eb', paddingLeft: '12px', color: '#6b7280', margin: '10px 0', fontStyle: 'italic' }}>
            {renderInlineBold(trimmed.slice(2))}
          </blockquote>
        )
      } else if (trimmed === '') {
        elements.push(<div key={idx} style={{ height: '8px' }} />)
      } else {
        elements.push(
          <p key={idx} style={{ margin: '6px 0', fontSize: '0.92rem', color: '#374151', lineHeight: 1.6 }}>
            {renderInlineBold(line)}
          </p>
        )
      }
    })

    if (inList) flushList('end')
    if (inTable) flushTable('end')

    return elements
  }

  return (
    <div className="ws-dash-layout">
      <WelcomeModal />
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>

        {/* ─── HOME VIEW ─── */}
        {view === 'home' && (
          <>
            <Topbar />
            <main className="ws-dash-body" style={{ background: '#ffffff', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <div style={{ maxWidth: 880, width: '100%', padding: '32px 20px 60px', boxSizing: 'border-box' }}>

                {/* Greeting + Day Quote */}
                <div style={{ marginBottom: 20 }}>
                  <h1 className="ws-home-greeting" style={{ textAlign: 'left', margin: 0, fontSize: '1.85rem', fontWeight: 700, color: '#0f172a', letterSpacing: '-0.025em', display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span aria-hidden="true" style={{ display: 'inline-flex', lineHeight: 1, flexShrink: 0 }}><DailyIcon dayIndex={dailyHeader.dayIndex} isNewYear={dailyHeader.isNewYear} /></span>
                    <span>{dailyHeader.day}, {userFullName}</span>
                  </h1>
                  <p style={{ margin: '6px 0 0', fontSize: '0.94rem', color: '#64748b' }}>
                    {dailyHeader.quote}
                  </p>
                </div>

                {/* Recent Chat Indicator Pill */}
                {sessions.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
                    <button
                      type="button"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '5px 12px',
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        borderRadius: 999,
                        fontSize: '0.78rem',
                        color: '#475569',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                        maxWidth: '100%'
                      }}
                      onClick={() => navigate(`/dashboard?session=${sessions[0].id}`)}
                      onMouseEnter={e => {
                        e.currentTarget.style.borderColor = '#cbd5e1'
                        e.currentTarget.style.background = '#f1f5f9'
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.borderColor = '#e2e8f0'
                        e.currentTarget.style.background = '#f8fafc'
                      }}
                      title="Open recent chat conversation"
                    >
                      <span style={{ color: '#64748b', fontWeight: 500 }}>Recent chat:</span>
                      <span style={{ color: '#0f172a', fontWeight: 600, maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {cleanChatTitle(sessions[0].title)}
                      </span>
                    </button>
                  </div>
                )}

                {/* Central AI Command Bar */}
                <div
                  className="ws-chat-input-wrapper"
                  style={{
                    width: '100%',
                    maxWidth: 'none',
                    margin: '0 0 14px 0',
                    boxSizing: 'border-box',
                    borderRadius: 14,
                    border: '1px solid #e2e8f0',
                    background: '#ffffff',
                    boxShadow: '0 2px 6px rgba(15,23,42,0.03), 0 8px 24px rgba(15,23,42,0.04)',
                    padding: '16px 16px 12px',
                  }}
                >
                  <textarea
                    className="ws-chat-textarea"
                    placeholder="Ask about overdue invoices, low stock, or draft a quote..."
                    value={homeInputText}
                    onChange={e => setHomeInputText(e.target.value)}
                    onKeyDown={e => handleKey(e, 'home')}
                    rows={2}
                    style={{ minHeight: 50, fontSize: '0.92rem' }}
                  />
                  <div className="ws-chat-input-controls" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className={`ws-chat-send-btn ${homeInputText.trim() ? 'active' : ''}`}
                      onClick={handleHomeSend}
                      disabled={!homeInputText.trim()}
                      title="Start new chat"
                      aria-label="Send prompt"
                    >
                      <ArrowUp size={16} />
                    </button>
                  </div>
                </div>

                {/* Quick-Action Prompt Chips */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 38 }}>
                  {[
                    { label: 'Overdue GST bills', prompt: 'Show all overdue GST invoices and pending amounts.' },
                    { label: 'Low-stock items', prompt: 'Which products are running low on stock right now?' },
                    { label: 'Today’s sales', prompt: 'Summarize today’s billed sales and collections.' },
                    { label: 'Draft quotation', prompt: 'Help me draft a new customer quotation.' },
                    { label: 'Supplier dues', prompt: 'List suppliers with pending payment balances.' },
                    { label: 'Top margin items', prompt: 'Which products have the highest profit margin?' },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setHomeInputText(chip.prompt)}
                      style={{
                        padding: '6px 13px',
                        borderRadius: 999,
                        border: '1px solid #e2e8f0',
                        background: '#ffffff',
                        color: '#334155',
                        fontSize: '0.78rem',
                        fontWeight: 500,
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        transition: 'border-color 0.15s ease, background 0.15s ease, color 0.15s ease',
                      }}
                      onMouseEnter={e => {
                        e.currentTarget.style.borderColor = '#2563eb'
                        e.currentTarget.style.background = '#eff6ff'
                        e.currentTarget.style.color = '#1d4ed8'
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.borderColor = '#e2e8f0'
                        e.currentTarget.style.background = '#ffffff'
                        e.currentTarget.style.color = '#334155'
                      }}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>


                {/* ── Notes Section ── */}
                {canAccessNotes && (
                  <section style={{ display: 'flex', flexDirection: 'column', width: '100%', marginBottom: 36 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                      <h2 style={{ fontSize: '0.92rem', fontWeight: 600, color: '#4b5563', margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
                        Notes
                        {!notesLoading && <span style={{ fontSize: '0.75rem', fontWeight: 550, color: '#9ca3af', marginLeft: 6 }}>{totalNotesCount}</span>}
                      </h2>
                      <Link to="/notes" style={{ fontSize: '0.8rem', fontWeight: 600, color: '#3d68f5', textDecoration: 'none' }}>View all</Link>
                    </div>

                    {notesLoading && (
                      <div style={{ display: 'flex', justifyContent: 'center', padding: '24px 0' }}>
                        <LogoLoader size={28} label="Loading notes" />
                      </div>
                    )}
                    {!notesLoading && recentNotes.length === 0 && (
                      <div style={{ padding: '28px 20px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, textAlign: 'center' }}>
                        <p style={{ fontSize: '0.85rem', fontWeight: 600, color: '#111827', margin: '0 0 4px' }}>No notes yet</p>
                        <p style={{ fontSize: '0.78rem', color: '#6b7280', margin: '0 0 14px' }}>Capture ideas, meeting notes and more</p>
                        <Link to="/notes" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 14px', background: '#2563eb', color: '#fff', borderRadius: 7, fontSize: '0.8rem', fontWeight: 600, textDecoration: 'none' }}>
                          <Plus size={13} /> New note
                        </Link>
                      </div>
                    )}
                    {!notesLoading && recentNotes.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {recentNotes.map(note => (
                          <Link key={note.id} to="/notes" style={{ textDecoration: 'none', display: 'block' }}>
                            <div style={{ padding: '12px 16px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, transition: 'border-color 0.1s, box-shadow 0.1s' }}
                              onMouseEnter={e => { e.currentTarget.style.borderColor = '#3d68f5'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(61,104,245,0.06)' }}
                              onMouseLeave={e => { e.currentTarget.style.borderColor = '#e5e7eb'; e.currentTarget.style.boxShadow = 'none' }}
                            >
                              <div style={{ fontSize: '0.845rem', fontWeight: 600, color: '#111827', marginBottom: 3 }}>{note.title}</div>
                              {note.body && <div style={{ fontSize: '0.78rem', color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{note.body}</div>}
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {/* ── Emails Section ── */}
                {canAccessEmails && (
                  <section style={{ display: 'flex', flexDirection: 'column', width: '100%', marginBottom: 20 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                      <h2 style={{ fontSize: '0.92rem', fontWeight: 600, color: '#4b5563', margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
                        Emails
                        {!emailsLoading && <span style={{ fontSize: '0.75rem', fontWeight: 550, color: '#9ca3af', marginLeft: 6 }}>{totalEmailsCount}</span>}
                      </h2>
                      <Link to="/emails" style={{ fontSize: '0.8rem', fontWeight: 600, color: '#3d68f5', textDecoration: 'none' }}>View all</Link>
                    </div>

                    {emailsLoading && (
                      <div style={{ display: 'flex', justifyContent: 'center', padding: '24px 0' }}>
                        <LogoLoader size={28} label="Loading emails" />
                      </div>
                    )}
                    {!emailsLoading && recentEmails.length === 0 && (
                      <div style={{ padding: '28px 20px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, textAlign: 'center' }}>
                        <p style={{ fontSize: '0.85rem', fontWeight: 600, color: '#111827', margin: '0 0 4px' }}>No emails yet</p>
                        <p style={{ fontSize: '0.78rem', color: '#6b7280', margin: '0 0 14px' }}>Compose your first email or wait for replies</p>
                        <Link to="/emails?compose=true" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 16px', background: '#2563eb', color: '#fff', borderRadius: 7, fontSize: '0.8rem', fontWeight: 600, textDecoration: 'none', transition: 'background 0.15s' }}>
                          <Plus size={13} /> Compose
                        </Link>
                      </div>
                    )}
                    {!emailsLoading && recentEmails.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {recentEmails.map(email => (
                          <Link key={email.id} to="/emails" style={{ textDecoration: 'none', display: 'block' }}>
                            <div style={{ padding: '12px 16px', background: email.is_read ? '#fff' : '#f8faff', border: `1px solid ${email.is_read ? '#e5e7eb' : '#c7d7fd'}`, borderRadius: 10, display: 'flex', gap: 12, alignItems: 'flex-start', transition: 'border-color 0.1s, box-shadow 0.1s' }}
                              onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 0 0 3px rgba(61,104,245,0.06)' }}
                              onMouseLeave={e => { e.currentTarget.style.boxShadow = 'none' }}
                            >
                              {!email.is_read && <div style={{ width: 7, height: 7, borderRadius: '50%', background: '#3d68f5', flexShrink: 0, marginTop: 5 }} />}
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                                  <span style={{ fontSize: '0.84rem', fontWeight: email.is_read ? 500 : 700, color: '#111827' }}>{email.from_name || email.from_email}</span>
                                  <span style={{ fontSize: '0.72rem', color: '#9ca3af', flexShrink: 0, marginLeft: 10 }}>
                                    {new Date(email.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' })}
                                  </span>
                                </div>
                                <div style={{ fontSize: '0.8rem', color: '#374151', fontWeight: email.is_read ? 400 : 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{email.subject}</div>
                                {email.preview && <div style={{ fontSize: '0.76rem', color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1 }}>{email.preview}</div>}
                              </div>
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </section>
                )}

              </div>
            </main>
          </>
        )}

        {/* ─── CHAT VIEW ─── */}
        {view === 'chat' && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, overflow: 'hidden', background: '#ffffff' }}>

            {/* Chat header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 24px', borderBottom: '1px solid #f1f5f9', background: '#ffffff', flexShrink: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: '0.92rem', fontWeight: 600, color: '#0f172a' }}>{chatTitle || 'Untitled chat'}</span>
                <button
                  onClick={() => setFavorited(!favorited)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2 }}
                  title={favorited ? "Remove favorite" : "Favorite chat"}
                >
                  <Star size={14} fill={favorited ? "#f59e0b" : "none"} stroke={favorited ? "#f59e0b" : "currentColor"} />
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {messages.length > 0 && (
                  <button
                    onClick={handleNewChatClick}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 11px', borderRadius: 8, border: '1px solid #e2e8f0', background: '#ffffff', fontSize: '0.78rem', fontWeight: 500, color: '#0f172a', cursor: 'pointer', transition: 'all 0.12s ease' }}
                    title="Start new chat"
                  >
                    <Plus size={14} />
                    <span>New chat</span>
                  </button>
                )}

                <div style={{ position: 'relative' }}>
                  <button
                    onClick={() => setShowHistory(!showHistory)}
                    style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: 5, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    title="History"
                  >
                    <Clock size={16} />
                  </button>
                  {showHistory && (
                    <div className="ws-chat-history-dropdown">
                      <div className="ws-chat-history-title">Recent Chats</div>
                      {sessions.length === 0 ? (
                        <div className="ws-chat-history-empty">No recent chats</div>
                      ) : (
                        sessions.map(s => (
                          <div
                            key={s.id}
                            className={`ws-chat-history-item ${s.conversation_id === conversationId ? 'active' : ''}`}
                            onClick={() => navigate(`/dashboard?session=${s.id}`)}
                          >
                            <div className="ws-chat-history-item-content">
                              <span className="ws-chat-history-item-title">{cleanChatTitle(s.title)}</span>
                              <span className="ws-chat-history-item-msg">{s.last_message}</span>
                            </div>
                            <button
                              className="ws-chat-history-delete-btn"
                              onClick={(e) => deleteSession(s.id, e)}
                              title="Delete chat"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                <div style={{ position: 'relative' }}>
                  <button
                    onClick={() => setShowMoreOptions(prev => !prev)}
                    style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: 5, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    title="More options"
                  >
                    <MoreVertical size={16} />
                  </button>
                  {showMoreOptions && (
                    <div style={{
                      position: 'absolute',
                      right: 0,
                      top: '100%',
                      marginTop: 4,
                      background: '#ffffff',
                      borderRadius: 8,
                      boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
                      border: '1px solid #e2e8f0',
                      padding: '4px',
                      minWidth: 140,
                      zIndex: 100
                    }}>
                      <button
                        onClick={() => {
                          setShowMoreOptions(false)
                          handleNewChatClick()
                        }}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 10px',
                          border: 'none',
                          background: 'transparent',
                          color: '#334155',
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                          borderRadius: 6,
                          textAlign: 'left'
                        }}
                        onMouseEnter={e => e.currentTarget.style.background = '#f1f5f9'}
                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                      >
                        <Plus size={13} />
                        <span>New chat</span>
                      </button>
                      <button
                        onClick={handleDeleteActiveChat}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 10px',
                          border: 'none',
                          background: 'transparent',
                          color: '#ef4444',
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                          borderRadius: 6,
                          textAlign: 'left'
                        }}
                        onMouseEnter={e => e.currentTarget.style.background = '#fee2e2'}
                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                      >
                        <Trash2 size={13} />
                        <span>Delete chat</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Chat message list area */}
            <main ref={chatScrollRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column' }}>
              {sessionLoading && (
                <div style={{ width: '100%', flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
                  <LogoLoader size={44} label="Loading conversation..." showLabel />
                </div>
              )}
              {!sessionLoading && messages.length === 0 && (
                <div style={{ width: '100%', flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '40px 16px 20px' }}>

                  {/* Title */}
                  <h1 style={{ fontSize: '1.55rem', fontWeight: 600, color: '#0f172a', margin: '0 0 28px', letterSpacing: '-0.02em', textAlign: 'center' }}>
                    What can I help with?
                  </h1>

                  {/* Main Central Card */}
                  <div style={{
                    width: '100%',
                    maxWidth: 640,
                    background: '#ffffff',
                    border: '1.5px solid #dbeafe',
                    borderRadius: 16,
                    padding: '16px 18px 12px',
                    boxShadow: '0 4px 20px rgba(59, 130, 246, 0.05)',
                    display: 'flex',
                    flexDirection: 'column',
                    transition: 'border-color 0.15s ease, box-shadow 0.15s ease'
                  }}>
                    <textarea
                      ref={textareaRef}
                      placeholder="Ask anything..."
                      value={inputText}
                      onChange={e => setInputText(e.target.value)}
                      onKeyDown={e => handleKey(e, 'chat')}
                      rows={3}
                      style={{
                        width: '100%',
                        border: 'none',
                        outline: 'none',
                        background: 'transparent',
                        fontSize: '0.92rem',
                        color: '#0f172a',
                        resize: 'none',
                        fontFamily: 'inherit'
                      }}
                    />

                    {/* Bottom controls row inside card */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                      <button
                        onClick={() => sendMessage()}
                        disabled={!inputText.trim() || isLoading}
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: '50%',
                          background: inputText.trim() && !isLoading ? '#3b82f6' : '#bfdbfe',
                          color: '#ffffff',
                          border: 'none',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: inputText.trim() && !isLoading ? 'pointer' : 'not-allowed',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        <ArrowUp size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Bottom Footer "Learn more" Card */}
                  <div style={{ marginTop: 44, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: 8, fontWeight: 500 }}>
                      Learn more
                    </span>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '12px 16px',
                      borderRadius: 14,
                      border: '1px solid #e2e8f0',
                      background: '#ffffff',
                      boxShadow: '0 1px 4px rgba(0,0,0,0.02)',
                      width: 340,
                      cursor: 'pointer'
                    }}>
                      <div style={{
                        width: 38,
                        height: 38,
                        borderRadius: 10,
                        border: '1px solid #e2e8f0',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#475569',
                        background: '#f8fafc',
                        flexShrink: 0
                      }}>
                        <GraduationCap size={20} />
                      </div>
                      <div>
                        <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#0f172a' }}>Ask Assistant</div>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>See what Ask Assistant can do for you</div>
                      </div>
                    </div>
                  </div>

                </div>
              )}

              {!sessionLoading && messages.length > 0 && (
                <div style={{ maxWidth: 920, width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {messages.map((msg, idx) => {
                    const msgKey = msg.id || `msg-${idx}`
                    const isUser = msg.role === 'user'
                    const feedback = msgFeedback[msgKey]
                    let prevUserIdx = -1
                    if (!isUser) {
                      for (let j = idx - 1; j >= 0; j -= 1) {
                        if (messages[j]?.role === 'user') {
                          prevUserIdx = j
                          break
                        }
                      }
                    }
                    const prevUserPrompt = prevUserIdx >= 0 ? (messages[prevUserIdx]?.content || '') : ''
                    return (
                      <div key={msgKey} style={{ display: 'flex', flexDirection: 'column', alignItems: isUser ? 'flex-end' : 'flex-start', gap: 6 }}>
                        <div style={{
                          maxWidth: isUser ? '80%' : '92%',
                          padding: '10px 14px',
                          borderRadius: isUser ? 16 : 12,
                          background: isUser ? '#0f172a' : '#f1f5f9',
                          color: isUser ? '#ffffff' : '#0f172a',
                          fontSize: '0.85rem',
                          lineHeight: 1.6,
                          minWidth: 0,
                          overflow: 'hidden'
                        }}>
                          {isUser ? renderContent(msg.content) : renderMarkdown(msg.content)}
                        </div>
                        {!isUser && (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, paddingLeft: 2 }}>
                            <button
                              type="button"
                              title="Copy"
                              aria-label="Copy message"
                              onClick={() => {
                                navigator.clipboard?.writeText(String(msg.content || '')).catch(() => { })
                                setCopiedMsgKey(msgKey)
                                setTimeout(() => setCopiedMsgKey(prev => (prev === msgKey ? null : prev)), 1500)
                              }}
                              style={{ width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', borderRadius: 6, background: 'transparent', color: copiedMsgKey === msgKey ? '#16a34a' : '#64748b', cursor: 'pointer' }}
                            >
                              {copiedMsgKey === msgKey ? <Check size={14} /> : <Copy size={14} />}
                            </button>
                            <button
                              type="button"
                              title={speakingMsgKey === msgKey ? 'Stop reading' : 'Read aloud'}
                              aria-label={speakingMsgKey === msgKey ? 'Stop reading aloud' : 'Read message aloud'}
                              onClick={() => {
                                if (!window.speechSynthesis) return
                                if (speakingMsgKey === msgKey) {
                                  window.speechSynthesis.cancel()
                                  setSpeakingMsgKey(null)
                                  return
                                }
                                window.speechSynthesis.cancel()
                                const utter = new SpeechSynthesisUtterance(String(msg.content || ''))
                                utter.onend = () => setSpeakingMsgKey(null)
                                utter.onerror = () => setSpeakingMsgKey(null)
                                setSpeakingMsgKey(msgKey)
                                window.speechSynthesis.speak(utter)
                              }}
                              style={{ width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', borderRadius: 6, background: 'transparent', color: speakingMsgKey === msgKey ? '#2563eb' : '#64748b', cursor: 'pointer' }}
                            >
                              <Volume2 size={14} />
                            </button>
                            <button
                              type="button"
                              title="Good response"
                              aria-label="Good response"
                              onClick={() => setMsgFeedback(prev => ({ ...prev, [msgKey]: prev[msgKey] === 'up' ? null : 'up' }))}
                              style={{ width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', borderRadius: 6, background: 'transparent', color: feedback === 'up' ? '#16a34a' : '#64748b', cursor: 'pointer' }}
                            >
                              <ThumbsUp size={14} />
                            </button>
                            <button
                              type="button"
                              title="Bad response"
                              aria-label="Bad response"
                              onClick={() => setMsgFeedback(prev => ({ ...prev, [msgKey]: prev[msgKey] === 'down' ? null : 'down' }))}
                              style={{ width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', borderRadius: 6, background: 'transparent', color: feedback === 'down' ? '#dc2626' : '#64748b', cursor: 'pointer' }}
                            >
                              <ThumbsDown size={14} />
                            </button>
                            <button
                              type="button"
                              title="Regenerate"
                              aria-label="Regenerate response"
                              disabled={isLoading || isStreaming || !prevUserPrompt}
                              onClick={() => {
                                if (!prevUserPrompt || isLoading || isStreaming || prevUserIdx < 0) return
                                void sendMessage(prevUserPrompt, { messages: messages.slice(0, prevUserIdx) })
                              }}
                              style={{ width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', borderRadius: 6, background: 'transparent', color: '#64748b', cursor: isLoading || isStreaming || !prevUserPrompt ? 'not-allowed' : 'pointer', opacity: isLoading || isStreaming || !prevUserPrompt ? 0.45 : 1 }}
                            >
                              <RefreshCw size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                  {isLoading && (
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      <ThinkingLoader size="md" variant="pill" loop />
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              )}
            </main>

            {/* Chat bottom floating input only when conversation has messages */}
            {messages.length > 0 && (
              <div style={{ padding: '12px 20px 20px', borderTop: '1px solid #e5e7eb', background: '#ffffff', flexShrink: 0 }}>
                <div style={{ maxWidth: 920, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: 12, background: '#ffffff', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <textarea
                    ref={textareaRef}
                    placeholder="Ask anything..."
                    value={inputText}
                    onChange={e => setInputText(e.target.value)}
                    onKeyDown={e => handleKey(e, 'chat')}
                    rows={1}
                    style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: '0.85rem', color: '#0f172a', resize: 'none', fontFamily: 'inherit' }}
                  />
                  <button
                    onClick={() => sendMessage()}
                    disabled={!inputText.trim() || isLoading}
                    style={{ width: 32, height: 32, borderRadius: 8, border: 'none', background: inputText.trim() && !isLoading ? '#2563eb' : '#e2e8f0', color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: inputText.trim() && !isLoading ? 'pointer' : 'not-allowed' }}
                  >
                    <ArrowUp size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  )
}
