import React, { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Plus, Search, Trash2, Loader2, Paperclip, X, ChevronLeft } from 'lucide-react'
import api from '../../api/client'
import { hasModulePermission, getFirstAccessibleRoute } from '../../utils/permissionUtils'
import LogoLoader from '../../components/ui/LogoLoader'
import EditIconButton from '../../components/ui/EditIconButton'
import { isRequestCanceled } from '../../hooks/useDebouncedValue'
import '../Dashboard/Dashboard.css'

function timeAgo(dateStr) {
  if (!dateStr) return ''
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

export default function Notes() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  // Redirect if user lacks notes permission
  useEffect(() => {
    if (!hasModulePermission('notes')) {
      const target = getFirstAccessibleRoute()
      if (target && target !== '/notes') {
        navigate(target, { replace: true })
      }
    }
  }, [navigate])

  const [notes, setNotes] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(null)
  const [mobileDetail, setMobileDetail] = useState(false)

  // Edit state
  const [editing, setEditing] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editBody, setEditBody] = useState('')
  const [editAttachName, setEditAttachName] = useState(null)
  const [editAttachData, setEditAttachData] = useState(null)
  const [saving, setSaving] = useState(false)

  // New note state
  const [showNew, setShowNew] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newBody, setNewBody] = useState('')
  const [newAttachName, setNewAttachName] = useState(null)
  const [newAttachData, setNewAttachData] = useState(null)
  const [creating, setCreating] = useState(false)
  const fetchRequestRef = useRef(0)
  const abortControllerRef = useRef(null)

  useEffect(() => {
    dispatch(setActiveNav('Notes'))
    if (hasModulePermission('notes')) {
      fetchNotes()
    }
    return () => abortControllerRef.current?.abort()
  }, [dispatch])

  const fetchNotes = async (q = '') => {
    const requestId = fetchRequestRef.current + 1
    fetchRequestRef.current = requestId
    const controller = new AbortController()
    abortControllerRef.current?.abort()
    abortControllerRef.current = controller
    setLoading(true)
    try {
      const searchParam = q ? `?search=${encodeURIComponent(q)}` : ''
      const res = await api.get(`/notes${searchParam}`, { signal: controller.signal })
      if (requestId !== fetchRequestRef.current) return
      const data = res.data?.data || []
      setNotes(data)
      // Keep selection in sync
      if (selected) {
        const updated = data.find(n => n.id === selected.id)
        setSelected(updated || data[0] || null)
      } else {
        setSelected(data[0] || null)
      }
    } catch (err) {
      if (requestId !== fetchRequestRef.current || isRequestCanceled(err)) return
      dispatch(addToast({ message: 'Failed to load notes', type: 'error' }))
    } finally {
      if (requestId === fetchRequestRef.current) setLoading(false)
    }
  }

  const hasMountedSearchRef = useRef(false)
  // Debounced search (skip duplicate fetch on initial mount)
  useEffect(() => {
    if (!hasMountedSearchRef.current) {
      hasMountedSearchRef.current = true
      return undefined
    }
    const t = setTimeout(() => fetchNotes(search), 300)
    return () => clearTimeout(t)
  }, [search])

  const handleSelect = (note) => {
    setSelected(note)
    setEditing(false)
    setMobileDetail(true)
  }

  const handleEdit = () => {
    setEditTitle(selected.title)
    setEditBody(selected.body || '')
    setEditAttachName(selected.attachment_name || null)
    setEditAttachData(selected.attachment_data || null)
    setEditing(true)
  }

  const handleFileChange = (e, mode) => {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (mode === 'new') {
        setNewAttachName(file.name)
        setNewAttachData(reader.result)
      } else {
        setEditAttachName(file.name)
        setEditAttachData(reader.result)
      }
      dispatch(addToast({ message: `Attached: ${file.name}`, type: 'success' }))
    }
    reader.readAsDataURL(file)
  }

  const handleSaveEdit = async () => {
    if (!editTitle.trim() || !selected) return
    const prevNotes = notes
    const prevSelected = selected
    const optimisticNote = {
      ...selected,
      title: editTitle.trim(),
      body: editBody,
      attachment_name: editAttachName,
      attachment_data: editAttachData,
      updated_at: new Date().toISOString()
    }
    setNotes(prev => prev.map(n => n.id === optimisticNote.id ? optimisticNote : n))
    setSelected(optimisticNote)
    setEditing(false)
    dispatch(addToast({ message: 'Note updated', type: 'success' }))

    setSaving(true)
    try {
      const res = await api.put(`/notes/${selected.id}`, {
        title: editTitle,
        body: editBody,
        attachment_name: editAttachName,
        attachment_data: editAttachData
      })
      const updated = res.data
      setNotes(prev => prev.map(n => n.id === updated.id ? updated : n))
      setSelected(updated)
    } catch {
      setNotes(prevNotes)
      setSelected(prevSelected)
      setEditing(true)
      dispatch(addToast({ message: 'Failed to update note. Reverted.', type: 'error' }))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id) => {
    try {
      await api.delete(`/notes/${id}`)
      const updated = notes.filter(n => n.id !== id)
      setNotes(updated)
      setSelected(updated[0] || null)
      setEditing(false)
      setMobileDetail(false)
      dispatch(addToast({ message: 'Note deleted', type: 'info' }))
    } catch {
      dispatch(addToast({ message: 'Failed to delete note', type: 'error' }))
    }
  }

  const handleAddNote = async () => {
    if (!newTitle.trim()) return
    const prevNotes = notes
    const prevSelected = selected
    const draftTitle = newTitle
    const draftBody = newBody
    const draftAttachName = newAttachName
    const draftAttachData = newAttachData
    const tempId = `temp-${Date.now()}`
    const optimisticNote = {
      id: tempId,
      title: draftTitle.trim(),
      body: draftBody,
      attachment_name: draftAttachName,
      attachment_data: draftAttachData,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }

    setNotes(prev => [optimisticNote, ...prev])
    setSelected(optimisticNote)
    setNewTitle('')
    setNewBody('')
    setNewAttachName(null)
    setNewAttachData(null)
    setShowNew(false)
    dispatch(addToast({ message: 'Note created', type: 'success' }))

    setCreating(true)
    try {
      const res = await api.post('/notes', {
        title: draftTitle,
        body: draftBody,
        attachment_name: draftAttachName,
        attachment_data: draftAttachData
      })
      const note = res.data
      setNotes(prev => prev.map(n => n.id === tempId ? note : n))
      setSelected(curr => (curr?.id === tempId ? note : curr))
    } catch {
      setNotes(prevNotes)
      setSelected(prevSelected)
      setNewTitle(draftTitle)
      setNewBody(draftBody)
      setNewAttachName(draftAttachName)
      setNewAttachData(draftAttachData)
      setShowNew(true)
      dispatch(addToast({ message: 'Failed to create note. Reverted.', type: 'error' }))
    } finally {
      setCreating(false)
    }
  }

  const filtered = search ? notes : notes

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar />
        <main className="ws-dash-body ws-dash-body-split" style={{ padding: 0, display: 'flex', overflow: 'hidden', flex: 1, minHeight: 0 }}>

          {/* ── Left panel: notes list ── */}
          <div className={`ws-notes-list-pane${mobileDetail ? ' mobile-hidden' : ''}`} style={{
            width: 280, flexShrink: 0,
            borderRight: '1px solid #e5e7eb',
            display: 'flex', flexDirection: 'column',
            background: '#fff', height: '100%', overflow: 'hidden'
          }}>
            {/* Header */}
            <div style={{ padding: '10px 16px', borderBottom: '1px solid #f3f4f6' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h1 style={{ fontSize: '1.05rem', fontWeight: 600, color: '#0f172a', margin: 0, paddingLeft: 0 }}>Notes</h1>
                <button
                  onClick={() => { setShowNew(true); setEditing(false) }}
                  className="attio-btn attio-btn-primary"
                  style={{ height: 26, fontSize: '0.75rem', padding: '2px 8px', gap: 4 }}
                >
                  <Plus size={13} /> New
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 6, padding: '3px 8px', height: 28 }}>
                <Search size={13} style={{ color: '#9ca3af' }} />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search notes…"
                  style={{ border: 'none', background: 'none', outline: 'none', fontSize: '0.78rem', color: '#374151', width: '100%' }}
                />
              </div>
            </div>

            {/* New note inline form */}
            {showNew && (
              <div style={{ padding: '12px 16px', borderBottom: '1px solid #f3f4f6', background: '#f8faff' }}>
                <input
                  autoFocus
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  placeholder="Note title"
                  style={{ width: '100%', padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: '0.83rem', outline: 'none', marginBottom: 6, boxSizing: 'border-box' }}
                />
                <textarea
                  value={newBody}
                  onChange={e => setNewBody(e.target.value)}
                  placeholder="Write your note…"
                  rows={3}
                  style={{ width: '100%', padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: '0.82rem', outline: 'none', resize: 'none', boxSizing: 'border-box', fontFamily: 'inherit', marginBottom: 6 }}
                />

                {/* Attachment info in Form */}
                {newAttachName ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyBetween: 'center', background: '#e0f2fe', color: '#0369a1', padding: '4px 8px', borderRadius: 5, fontSize: '0.72rem', marginBottom: 8 }}>
                    <Paperclip size={10} style={{ marginRight: 4 }} />
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{newAttachName}</span>
                    <button onClick={() => { setNewAttachName(null); setNewAttachData(null) }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#0369a1', display: 'flex' }}>
                      <X size={12} />
                    </button>
                  </div>
                ) : null}

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <label style={{ display: 'flex', alignItems: 'center', justifyCenter: 'center', width: 28, height: 28, border: '1px solid #d1d5db', borderRadius: 6, background: '#fff', cursor: 'pointer', flexShrink: 0, paddingLeft: 6 }}>
                    <input type="file" onChange={e => handleFileChange(e, 'new')} style={{ display: 'none' }} />
                    <Paperclip size={13} style={{ color: '#6b7280' }} />
                  </label>
                  <button
                    onClick={handleAddNote}
                    disabled={creating || !newTitle.trim()}
                    className="btn-blue"
                    style={{ flex: 1, justifyContent: 'center', background: creating ? '#9ca3af' : undefined, cursor: creating ? 'not-allowed' : 'pointer' }}
                  >
                    {creating ? <Loader2 size={12} className="ws-chat-loader-spin" /> : null}
                    Save
                  </button>
                  <button onClick={() => { setShowNew(false); setNewTitle(''); setNewBody(''); setNewAttachName(null); setNewAttachData(null) }} style={{ flex: 1, padding: '5px 0', background: '#f3f4f6', color: '#374151', border: 'none', borderRadius: 6, fontSize: '0.78rem', cursor: 'pointer' }}>Cancel</button>
                </div>
              </div>
            )}

            {/* List */}
            <div style={{ flex: 1, overflowY: 'auto' }}>
              {loading && (
                <LogoLoader className="ws-logo-loader-section" size={36} label="Loading notes..." showLabel />
              )}
              {!loading && filtered.length === 0 && (
                <div style={{ padding: 24, textAlign: 'center', color: '#9ca3af', fontSize: '0.82rem' }}>
                  <p style={{ margin: 0 }}>{search ? 'No notes match search' : 'No notes created yet'}</p>
                </div>
              )}
              {!loading && filtered.length > 0 && (
                filtered.map(note => (
                  <button
                    type="button"
                    key={note.id}
                    onClick={() => handleSelect(note)}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      fontFamily: 'inherit',
                      padding: '10px 14px',
                      border: 'none',
                      borderBottom: '1px solid #f3f4f6',
                      cursor: 'pointer',
                      background: selected?.id === note.id ? '#eff6ff' : '#fff',
                      borderLeft: selected?.id === note.id ? '3px solid #2563eb' : '3px solid transparent',
                      transition: 'background 0.15s'
                    }}
                  >
                    <div style={{ fontSize: '0.84rem', fontWeight: 500, color: '#0f172a', marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {note.title}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 4 }}>
                      {note.body || 'No description'}
                    </div>
                    <div style={{ fontSize: '0.7rem', color: '#9ca3af' }}>{timeAgo(note.updated_at)}</div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* ── Right panel: note detail / edit ── */}
          <div className={`ws-notes-detail-pane${mobileDetail ? ' mobile-open' : ''}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', background: '#fff', height: '100%', overflow: 'hidden' }}>
            {selected ? (
              <>
                {/* Detail header */}
                <div className="ws-note-detail-header" style={{ padding: '18px 28px', borderBottom: '1px solid #f3f4f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0, gap: 8 }}>
                  <button type="button" className="ws-split-back-btn" onClick={() => setMobileDetail(false)} aria-label="Back to notes list">
                    <ChevronLeft size={16} /> Back
                  </button>
                  {editing ? (
                    <input
                      value={editTitle}
                      onChange={e => setEditTitle(e.target.value)}
                      className="ws-note-detail-title"
                      style={{ fontSize: '1.1rem', fontWeight: 700, color: '#111827', border: 'none', outline: 'none', flex: 1 }}
                    />
                  ) : (
                    <h2 className="ws-note-detail-title" style={{ fontSize: '1.1rem', fontWeight: 700, color: '#111827', margin: 0, flex: 1, minWidth: 0 }}>{selected.title}</h2>
                  )}
                  <div className="ws-note-detail-actions" style={{ display: 'flex', gap: 8, flexShrink: 0, marginLeft: 16 }}>
                    {editing ? (
                      <>
                        <button
                          onClick={handleSaveEdit}
                          disabled={saving}
                          className="btn-blue"
                          style={{ opacity: saving ? 0.7 : 1, cursor: saving ? 'not-allowed' : 'pointer' }}
                        >
                          {saving ? <Loader2 size={12} className="ws-chat-loader-spin" /> : null}
                          Save
                        </button>
                        <button onClick={() => setEditing(false)} style={{ padding: '6px 14px', background: '#f3f4f6', color: '#374151', border: 'none', borderRadius: 7, fontSize: '0.8rem', cursor: 'pointer' }}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <EditIconButton onClick={handleEdit} title="Edit Note" label="Edit" />
                        <button onClick={() => handleDelete(selected.id)} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 12px', background: '#fff1f2', border: '1px solid #fecdd3', borderRadius: 7, fontSize: '0.8rem', color: '#e11d48', cursor: 'pointer' }}>
                          <Trash2 size={13} /> Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Note body */}
                <div className="ws-split-detail-body" style={{ flex: 1, padding: '24px 28px', overflowY: 'auto' }}>
                  <div style={{ fontSize: '0.74rem', color: '#9ca3af', marginBottom: 18 }}>
                    Last edited {timeAgo(selected.updated_at)}
                  </div>
                  {editing ? (
                    <>
                      <textarea
                        value={editBody}
                        onChange={e => setEditBody(e.target.value)}
                        style={{ width: '100%', minHeight: 280, border: '1px solid #e5e7eb', borderRadius: 8, padding: '14px', fontSize: '0.9rem', color: '#374151', lineHeight: 1.75, outline: 'none', resize: 'vertical', fontFamily: 'inherit', boxSizing: 'border-box', marginBottom: 12 }}
                      />

                      {/* Editing Attachment selection */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 12px', border: '1px solid #d1d5db', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: '0.8rem', color: '#374151' }}>
                          <input type="file" onChange={e => handleFileChange(e, 'edit')} style={{ display: 'none' }} />
                          <Paperclip size={13} /> Attach File
                        </label>

                        {editAttachName ? (
                          <div style={{ display: 'flex', alignItems: 'center', background: '#e0f2fe', color: '#0369a1', padding: '4px 10px', borderRadius: 5, fontSize: '0.76rem' }}>
                            <span style={{ marginRight: 6 }}>{editAttachName}</span>
                            <button onClick={() => { setEditAttachName(null); setEditAttachData(null) }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#0369a1', display: 'flex' }}>
                              <X size={12} />
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <>
                      <p style={{ fontSize: '0.9rem', color: selected.body ? '#374151' : '#9ca3af', fontStyle: selected.body ? 'normal' : 'italic', lineHeight: 1.75, margin: '0 0 20px', whiteSpace: 'pre-wrap' }}>
                        {selected.body || 'No content. Click Edit to add some.'}
                      </p>

                      {/* Display attachment */}
                      {selected.attachment_name && selected.attachment_data ? (
                        <div style={{ marginTop: 24, padding: '12px 16px', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 10, maxWidth: 400 }}>
                          <Paperclip size={14} style={{ color: '#6b7280' }} />
                          <span style={{ fontSize: '0.82rem', fontWeight: 500, color: '#374151', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {selected.attachment_name}
                          </span>
                          <a
                            href={selected.attachment_data}
                            download={selected.attachment_name}
                            style={{ fontSize: '0.8rem', fontWeight: 600, color: '#3d68f5', textDecoration: 'none' }}
                          >
                            Download
                          </a>
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              </>
            ) : !loading && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#9ca3af' }}>
                <p style={{ fontSize: '0.875rem', fontWeight: 500 }}>Select a note or create a new one</p>
              </div>
            )}
          </div>

        </main>
      </div>
    </div>
  )
}
