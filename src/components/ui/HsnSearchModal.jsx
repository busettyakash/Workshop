import React, { useEffect, useRef, useState } from 'react'
import { Loader2, Search, Upload, X } from 'lucide-react'
import api from '../../api/client'
import { useAppDispatch } from '../../redux/hooks'
import { addToast } from '../../redux/slices/uiSlice'
import { useDialogA11y } from '../../hooks/useDialogA11y'

export default function HsnSearchModal({ isOpen, onClose, onSelect, initialQuery = '' }) {
  const dispatch = useAppDispatch()
  const [searchBy, setSearchBy] = useState('byDesc')
  const [category, setCategory] = useState('goods')
  const [queryText, setQueryText] = useState(initialQuery)
  const [matches, setMatches] = useState([])
  const [totalCount, setTotalCount] = useState(null)
  const [fileMeta, setFileMeta] = useState(null)
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const activeRole = String(
    typeof window !== 'undefined' ? (window.sessionStorage?.getItem('ws_active_role') || 'owner') : 'owner'
  ).trim().toLowerCase()
  const canUploadHsn = !activeRole || activeRole === 'owner' || activeRole === 'admin'
  const fileInputRef = useRef(null)
  const dialogRef = useRef(null)
  const searchInputRef = useRef(null)
  const reqIdRef = useRef(0)

  useDialogA11y({
    isOpen,
    dialogRef,
    initialFocusRef: searchInputRef,
    onClose,
  })

  useEffect(() => {
    if (!isOpen) return
    setQueryText(initialQuery || '')
    setSearchError('')
    setMatches([])
    setLoading(true)
  }, [isOpen, initialQuery])

  useEffect(() => {
    if (!isOpen) return undefined
    setLoading(true)
    setSearchError('')
    setMatches([])
    const timer = window.setTimeout(async () => {
      const reqId = reqIdRef.current + 1
      reqIdRef.current = reqId
      try {
        const { data } = await api.get('/gst/hsn-search', {
          params: { q: queryText.trim(), searchBy, category, limit: 30 },
        })
        if (reqId !== reqIdRef.current) return
        setMatches(Array.isArray(data?.matches) ? data.matches : [])
        setTotalCount(typeof data?.totalCount === 'number' ? data.totalCount : 0)
        if (data?.meta) setFileMeta(data.meta)
      } catch (err) {
        if (reqId === reqIdRef.current) {
          setMatches([])
          setSearchError(err?.response?.data?.error || 'Failed to search HSN/SAC codes. Please try again.')
        }
      } finally {
        if (reqId === reqIdRef.current) setLoading(false)
      }
    }, 250)
    return () => {
      window.clearTimeout(timer)
      reqIdRef.current += 1
    }
  }, [isOpen, queryText, searchBy, category, refreshTick])

  const handleUploadXlsx = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      dispatch(addToast({ message: 'Please upload the official HSN_SAC.xlsx file from gst.gov.in.', type: 'warning' }))
      return
    }
    setUploading(true)
    try {
      const buf = await file.arrayBuffer()
      const bytes = new Uint8Array(buf)
      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCodePoint(...bytes.subarray(i, i + 0x8000))
      }
      const base64 = btoa(binary)
      const { data } = await api.post('/gst/hsn-master/upload', { fileBase64: base64, fileName: file.name })
      dispatch(addToast({
        message: `Loaded ${data?.count || 0} official GST portal HSN/SAC codes.`,
        type: 'success',
      }))
      setTotalCount(data?.count || 0)
      if (data?.meta) setFileMeta(data.meta)
      setRefreshTick(t => t + 1)
    } catch (err) {
      dispatch(addToast({
        message: err?.response?.data?.error || 'Failed to upload HSN_SAC.xlsx',
        type: 'error',
      }))
    } finally {
      setUploading(false)
    }
  }

  if (!isOpen) return null

  return (
    <dialog
      open
      aria-modal="true"
      aria-label="Search HSN/SAC Code"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        maxWidth: 'none',
        maxHeight: 'none',
        margin: 0,
        border: 'none',
        background: 'rgba(15, 23, 42, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1300,
        padding: 16,
      }}
    >
      <div
        ref={dialogRef}
        style={{
          background: '#fff',
          borderRadius: 12,
          width: '100%',
          maxWidth: 820,
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          border: '1px solid #e2e8f0',
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.16)',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '16px 24px', borderBottom: '1px solid #e2e8f0' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: '#0f172a' }}>Search HSN/SAC Code</h3>
            <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: '#64748b' }}>
              Search official GST portal Goods (HSN) and Services (SAC) codes and click a row to fill your form.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close search modal"
            onClick={onClose}
            style={{ background: 'none', border: 'none', padding: 4, cursor: 'pointer', color: '#64748b', borderRadius: 6 }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: '14px 24px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'center', justifyContent: 'space-between', fontSize: '0.8rem', color: '#334155' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <strong>Search By:</strong>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="radio" name="hsnSearchBy" checked={searchBy === 'byCode'} onChange={() => setSearchBy('byCode')} />
                <span>HSN/SAC Code</span>
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="radio" name="hsnSearchBy" checked={searchBy === 'byDesc'} onChange={() => setSearchBy('byDesc')} />
                <span>HSN/SAC Description</span>
              </label>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <strong>Search Under:</strong>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="radio" name="hsnCategory" checked={category === 'goods'} onChange={() => setCategory('goods')} />
                <span>Goods</span>
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="radio" name="hsnCategory" checked={category === 'services'} onChange={() => setCategory('services')} />
                <span>Services</span>
              </label>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
              <input
                ref={searchInputRef}
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder={searchBy === 'byCode' ? 'Enter HSN/SAC code' : 'Enter product description'}
                style={{ width: '100%', padding: '8px 12px 8px 32px', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: '0.84rem', outline: 'none', boxSizing: 'border-box' }}
              />
            </div>
            {canUploadHsn && (
              <>
                <input ref={fileInputRef} type="file" accept=".xlsx" onChange={handleUploadXlsx} style={{ display: 'none' }} />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 12px', fontSize: '0.76rem', fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', cursor: 'pointer', whiteSpace: 'nowrap' }}
                >
                  {uploading ? <Loader2 size={14} className="ws-spin" /> : <Upload size={14} />}
                  {uploading ? 'Loading...' : 'Upload HSN_SAC.xlsx'}
                </button>
              </>
            )}
          </div>
        </div>

        <div style={{ padding: '8px 24px', background: '#fffbeb', borderBottom: '1px solid #fde68a', fontSize: '0.75rem', color: '#92400e', lineHeight: 1.4 }}>
          <strong>Note:</strong> If you have any doubt, verify the exact HSN/SAC code directly on{' '}
          <a href="https://services.gst.gov.in/services/searchhsnsac" target="_blank" rel="noreferrer" style={{ color: '#92400e', fontWeight: 600, textDecoration: 'underline' }}>
            gst.gov.in ↗
          </a>{' '}
          (<em>Services → User Services → Search HSN Code</em>) or your supplier&apos;s GST invoice.
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '12px 24px' }}>
          {(() => {
            if (loading) {
              return (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 40, color: '#64748b', fontSize: '0.84rem' }}>
                  <Loader2 size={16} className="ws-spin" /> Searching...
                </div>
              )
            }
            if (searchError) {
              return (
                <div style={{ padding: 36, textAlign: 'center', color: '#dc2626', fontSize: '0.84rem', lineHeight: 1.6 }}>
                  <div>{searchError}</div>
                  <button
                    type="button"
                    onClick={() => setRefreshTick(t => t + 1)}
                    style={{ marginTop: 12, padding: '6px 14px', fontSize: '0.78rem', fontWeight: 600, borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', cursor: 'pointer' }}
                  >
                    Retry
                  </button>
                </div>
              )
            }
            if (totalCount === 0) {
              return (
                <div style={{ padding: 36, textAlign: 'center', color: '#475569', fontSize: '0.84rem', lineHeight: 1.6 }}>
                  No official HSN/SAC directory loaded yet.<br />
                  {canUploadHsn ? (
                    <>
                      Download <strong>HSN_SAC.xlsx</strong> from{' '}
                      <a href="https://services.gst.gov.in/services/searchhsnsac" target="_blank" rel="noreferrer" style={{ color: '#2563eb', fontWeight: 600 }}>
                        gst.gov.in ↗
                      </a>{' '}
                      and click <strong>Upload HSN_SAC.xlsx</strong> above to load all official Goods &amp; Services codes.
                    </>
                  ) : (
                    <>
                      Please ask your workspace <strong>Admin</strong> or <strong>Owner</strong> to upload the official{' '}
                      <strong>HSN_SAC.xlsx</strong> file from gst.gov.in.
                    </>
                  )}
                </div>
              )
            }
            if (matches.length === 0) {
              return (
                <div style={{ padding: 36, textAlign: 'center', color: '#94a3b8', fontSize: '0.84rem' }}>
                  {queryText.trim() ? 'No matching HSN/SAC codes found.' : 'Type a code or product description to search.'}
                </div>
              )
            }
            return (
            <table className="attio-table" style={{ width: '100%', fontSize: '0.8rem' }}>
              <thead>
                <tr>
                  <th style={{ width: 90 }}>Chapter Head</th>
                  <th style={{ width: 120 }}>HSN/SAC Code</th>
                  <th>Technical Description</th>
                  <th style={{ width: 80, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {matches.map(row => (
                  <tr key={row.code}>
                    <td style={{ fontFamily: 'monospace', color: '#475569' }}>{row.chapter}</td>
                    <td style={{ fontFamily: 'monospace', fontWeight: 700, color: '#15803d' }}>{row.code}</td>
                    <td style={{ color: '#334155', whiteSpace: 'normal', lineHeight: 1.4 }}>{row.description}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={() => { onSelect(row.code, row.description); onClose() }}
                        style={{ padding: '4px 10px', fontSize: '0.74rem', fontWeight: 600, borderRadius: 6, border: '1px solid #86efac', background: '#f0fdf4', color: '#15803d', cursor: 'pointer' }}
                      >
                        Use
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            )
          })()}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 24px', borderTop: '1px solid #e2e8f0', fontSize: '0.74rem', color: '#64748b' }}>
          <span>
            {typeof totalCount === 'number' && totalCount > 0 ? (
              <>
                <strong>{fileMeta?.fileName || 'HSN_SAC.xlsx'}</strong>
                {fileMeta?.fileModifiedAt ? ` · Modified ${new Date(fileMeta.fileModifiedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}
                {` · ${totalCount.toLocaleString('en-IN')} codes`}
              </>
            ) : 'Upload HSN_SAC.xlsx once to enable instant search'}
          </span>
          <a href="https://services.gst.gov.in/services/searchhsnsac" target="_blank" rel="noreferrer" style={{ color: '#2563eb', textDecoration: 'none', fontWeight: 500 }}>
            Open gst.gov.in ↗
          </a>
        </div>
      </div>
    </dialog>
  )
}
