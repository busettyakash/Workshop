import React, { useEffect, useRef, useState } from 'react'
import { FileUp, X, Loader2, Trash2, Plus, CheckCircle2, AlertCircle } from 'lucide-react'
import api from '../../api/client'
import { useDialogA11y } from '../../hooks/useDialogA11y'
import { isContainerUomName } from '../../pages/Products/productUnitHelpers'

const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'])
const MAX_SIZE_BYTES = 10 * 1024 * 1024

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      resolve(result)
    }
    reader.onerror = () => reject(new Error('Failed to read selected file.'))
    reader.readAsDataURL(file)
  })
}

let nextBillRowSeq = 1
function createIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `import-stock-${crypto.randomUUID()}`
  }
  return `import-stock-${Date.now()}-${nextBillRowSeq}`
}

function createEmptyItem() {
  const rowId = `bill-row-${nextBillRowSeq++}`
  return {
    id: rowId,
    idempotency_key: createIdempotencyKey(),
    name: '',
    official_hsn: '',
    category: '',
    stock: 1,
    unit: 'pcs',
    unit_name: '',
    package_quantity: 1,
    buying_price: '',
    price_covers: '',
    selling_price: '',
    tax_rate: 0,
  }
}

const INPUT_STYLE = {
  width: '100%',
  height: 34,
  padding: '0 10px',
  border: '1px solid #d1d5db',
  borderRadius: 6,
  background: '#ffffff',
  color: '#0f172a',
  fontSize: '0.8125rem',
  fontFamily: 'inherit',
  boxSizing: 'border-box',
  outline: 'none',
}

const LABEL_STYLE = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  fontSize: '0.72rem',
  fontWeight: 500,
  color: '#475569',
}

export default function UploadBillModal({ onClose, onSaved }) {
  const dialogRef = useRef(null)
  const fileInputRef = useRef(null)
  const hasSavedAnyRef = useRef(false)
  const savedCountRef = useRef(0)
  const pendingPayloadsRef = useRef(new Map())
  const [lastFile, setLastFile] = useState(null)
  const [parsing, setParsing] = useState(false)
  const [parseProgress, setParseProgress] = useState(0)
  const [parseStage, setParseStage] = useState('')
  const progressTimerRef = useRef(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [fileName, setFileName] = useState('')
  const [parsed, setParsed] = useState(false)
  const [status, setStatus] = useState('active')
  const [supplier, setSupplier] = useState({
    buyer_name: '',
    buyer_phone: '',
    buyer_city: '',
    buyer_state: '',
    gstin: '',
  })
  const [invoiceMeta, setInvoiceMeta] = useState({ invoice_number: '', invoice_date: '', grand_total: null })
  const [items, setItems] = useState([])

  const handleClose = () => {
    if (!saving) onClose(hasSavedAnyRef.current)
  }

  useEffect(() => () => {
    if (progressTimerRef.current) clearInterval(progressTimerRef.current)
  }, [])

  useDialogA11y({ isOpen: true, containerRef: dialogRef, onClose: handleClose })

  const handleFile = async (file) => {
    if (!file) return
    setError('')
    const mime = String(file.type || '').toLowerCase()
    if (!ACCEPTED_TYPES.has(mime)) {
      if (fileInputRef.current) fileInputRef.current.value = ''
      setError('Upload a JPG, PNG, WebP image or PDF bill.')
      return
    }
    if (file.size > MAX_SIZE_BYTES) {
      if (fileInputRef.current) fileInputRef.current.value = ''
      setError('File size must be under 10 MB.')
      return
    }
    setLastFile(file)
    setFileName(file.name)
    setParsing(true)
    setParseProgress(8)
    setParseStage('Reading file...')
    if (progressTimerRef.current) clearInterval(progressTimerRef.current)
    progressTimerRef.current = setInterval(() => {
      setParseProgress((prev) => {
        if (prev >= 92) return prev
        let step = 1
        if (prev < 50) step = 6
        else if (prev < 78) step = 3
        const next = Math.min(92, prev + step)
        if (next >= 55) setParseStage('Extracting supplier & item details...')
        else if (next >= 22) setParseStage('Uploading bill...')
        return next
      })
    }, 350)
    try {
      const fileBase64 = await readFileAsBase64(file)
      setParseProgress((prev) => Math.max(prev, 24))
      setParseStage('Uploading bill...')
      const { data } = await api.post('/import-stock/parse-bill', {
        fileBase64,
        mimeType: mime,
      }, { timeout: 95000 })
      if (progressTimerRef.current) {
        clearInterval(progressTimerRef.current)
        progressTimerRef.current = null
      }
      setParseProgress(100)
      setParseStage('Done!')
      setSupplier({
        buyer_name: data?.supplier?.buyer_name || '',
        buyer_phone: data?.supplier?.buyer_phone || '',
        buyer_city: data?.supplier?.buyer_city || '',
        buyer_state: data?.supplier?.buyer_state || '',
        gstin: data?.supplier?.gstin || '',
      })
      setInvoiceMeta({
        invoice_number: data?.invoice?.invoice_number || '',
        invoice_date: data?.invoice?.invoice_date || '',
        grand_total: data?.invoice?.grand_total ?? null,
      })
      const extracted = Array.isArray(data?.items) && data.items.length > 0
        ? data.items.map((it) => {
          const qty = Number.parseFloat(it?.stock)
          const pkgQty = Number.parseFloat(it?.package_quantity) || 1
          const hasPack = isContainerUomName(it?.unit_name) && pkgQty > 1
          const buy = Number.parseFloat(it?.buying_price)
          const pc = Number.parseFloat(it?.price_covers)
          const lineAmt = Number.parseFloat(it?.line_amount)
          const normalized = {
            ...createEmptyItem(),
            ...it,
            selling_price: '',
          }
          // Determine the true per-base-unit rate by cross-checking against line_amount
          // so per-pack rates (e.g. 200 Bags * ₹1,600 = ₹3,20,000 or 5 boxs * ₹350 = ₹1,750)
          // are never over-multiplied by package_quantity.
          if (hasPack && Number.isFinite(buy) && buy >= 0 && Number.isFinite(pc) && pc > 0) {
            const hasLineCheck = Number.isFinite(qty) && qty > 0 && Number.isFinite(lineAmt) && lineAmt > 0
            const totalAsQuoted = hasLineCheck ? qty * pkgQty * (buy / pc) : Number.NaN
            const totalAsPerPack = hasLineCheck ? qty * buy : Number.NaN
            const matchesPerPack = hasLineCheck
              && Math.abs(totalAsPerPack - lineAmt) <= Math.max(1, lineAmt * 0.02)
              && Math.abs(totalAsPerPack - lineAmt) < Math.abs(totalAsQuoted - lineAmt)

            const perBaseUnitRate = matchesPerPack ? (buy / pkgQty) : (buy / pc)
            normalized.buying_price = Math.round((perBaseUnitRate * pkgQty) * 100) / 100
            normalized.price_covers = pkgQty
          }
          const rawStoredBuy = Number.parseFloat(normalized.buying_price)
          const rawStoredPc = Number.parseFloat(normalized.price_covers)
          const baseBuyRate = (Number.isFinite(rawStoredBuy) && rawStoredBuy >= 0 && Number.isFinite(rawStoredPc) && rawStoredPc > 0)
            ? (rawStoredBuy / rawStoredPc)
            : null
          return {
            ...normalized,
            _base_buy_rate: baseBuyRate,
          }
        })
        : [createEmptyItem()]
      setItems(extracted)
      savedCountRef.current = 0
      pendingPayloadsRef.current.clear()
      setParsed(true)
    } catch (err) {
      if (fileInputRef.current) fileInputRef.current.value = ''
      const serverMsg = err?.response?.data?.error
      if (serverMsg) {
        setError(serverMsg)
      } else if (err?.code === 'ECONNABORTED') {
        setError('Bill extraction timed out. Please retry or upload a smaller/clearer image.')
      } else if (err?.response?.status === 413) {
        setError('File is too large for upload. Please keep it under 10 MB.')
      } else if (!err?.response) {
        setError('Could not reach the server. Please check that the backend is running and retry.')
      } else {
        setError('Could not extract bill details. Please try another file.')
      }
    } finally {
      if (progressTimerRef.current) {
        clearInterval(progressTimerRef.current)
        progressTimerRef.current = null
      }
      setParsing(false)
    }
  }

  const updateItem = (idx, key, val) => {
    setItems((prev) => prev.map((it, i) => {
      if (i !== idx) return it
      const next = { ...it, [key]: val }
      const getEffectiveCovers = (item) => {
        const pc = Number.parseFloat(item.price_covers)
        if (Number.isFinite(pc) && pc > 0) return pc
        const isContainer = isContainerUomName(item.unit_name)
        const pkg = Number.parseFloat(item.package_quantity)
        return isContainer && Number.isFinite(pkg) && pkg > 0 ? pkg : 1
      }
      if (key === 'buying_price') {
        const b = Number.parseFloat(val)
        const pc = getEffectiveCovers(it)
        next._base_buy_rate = (Number.isFinite(b) && b >= 0 && pc > 0) ? (b / pc) : null
      } else if (key === 'package_quantity' || key === 'unit_name') {
        const b = Number.parseFloat(it.buying_price)
        const pc = getEffectiveCovers(next)
        next._base_buy_rate = (Number.isFinite(b) && b >= 0 && pc > 0) ? (b / pc) : null
      } else if (key === 'price_covers') {
        const nextPc = Number.parseFloat(val)
        const currentBuy = Number.parseFloat(it.buying_price)
        const prevPc = getEffectiveCovers(it)
        const baseRate = Number.isFinite(it._base_buy_rate)
          ? it._base_buy_rate
          : null
        const fallbackRate = (Number.isFinite(currentBuy) && currentBuy >= 0 && prevPc > 0) ? currentBuy / prevPc : null
        const resolvedBaseRate = baseRate ?? fallbackRate
        if (Number.isFinite(nextPc) && nextPc > 0 && Number.isFinite(resolvedBaseRate)) {
          next.buying_price = Math.round((resolvedBaseRate * nextPc) * 100) / 100
          next._base_buy_rate = resolvedBaseRate
        }
      }
      return next
    }))
  }

  const removeItem = (idx) => {
    setItems((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleSave = async () => {
    setError('')
    const validItems = items.filter((it) => String(it.name || '').trim())
    if (validItems.length === 0) {
      setError('Add at least one item with a product name.')
      return
    }
    const missingQty = validItems.find((it) => {
      const q = Number.parseFloat(it.stock)
      return it.stock === '' || it.stock === null || it.stock === undefined || !Number.isFinite(q) || q < 0
    })
    if (missingQty) {
      setError(`Enter a valid quantity for "${missingQty.name}".`)
      return
    }
    const missingBuy = validItems.find((it) => {
      if (it.buying_price === '' || it.buying_price === null || it.buying_price === undefined) return false
      const bp = Number.parseFloat(it.buying_price)
      return !Number.isFinite(bp) || bp < 0
    })
    if (missingBuy) {
      setError(`Enter a valid Buying Price for "${missingBuy.name}".`)
      return
    }
    const missingSell = validItems.find((it) => {
      const sp = Number.parseFloat(it.selling_price)
      return !Number.isFinite(sp) || sp < 0
    })
    if (missingSell) {
      setError(`Enter a valid Selling Price for "${missingSell.name}".`)
      return
    }

    setSaving(true)
    const savedIds = new Set()
    try {
      const noteParts = []
      if (invoiceMeta.invoice_number) noteParts.push(`Supplier Bill #${invoiceMeta.invoice_number}`)
      if (invoiceMeta.invoice_date) noteParts.push(`Date: ${invoiceMeta.invoice_date}`)
      if (supplier.gstin) noteParts.push(`Supplier GSTIN: ${supplier.gstin}`)
      const baseNote = noteParts.join(' · ') || null

      for (const it of validItems) {
        const pc = Number.parseFloat(it.price_covers || 0)
        const bw = Number.parseFloat(it.package_quantity || 1) || 1
        const enteredSell = Number.parseFloat(it.selling_price)
        const storedSell = (pc > 0 && bw > 0 && pc !== bw)
          ? Math.round(((enteredSell / pc) * bw) * 100) / 100
          : enteredSell

        const idemKey = it.idempotency_key || createIdempotencyKey()
        const retained = pendingPayloadsRef.current.get(it.id)
        const requestKey = retained?.key || idemKey
        const requestPayload = retained?.payload || {
          name: it.name.trim(),
          official_hsn: String(it.official_hsn || '').trim() || undefined,
          category: it.category ? it.category.trim() : null,
          stock: Number.parseFloat(it.stock) || 0,
          unit: String(it.unit || 'pcs').trim(),
          unit_name: String(it.unit_name || '').trim() || null,
          package_quantity: bw,
          buying_price: it.buying_price !== '' ? Number.parseFloat(it.buying_price) : null,
          price_covers: pc > 0 ? pc : null,
          price: storedSell,
          status,
          buyer_name: supplier.buyer_name.trim() || null,
          buyer_phone: supplier.buyer_phone.trim() || null,
          buyer_city: supplier.buyer_city.trim() || null,
          buyer_state: supplier.buyer_state.trim() || null,
          note: baseNote,
        }
        pendingPayloadsRef.current.set(it.id, { key: requestKey, payload: requestPayload })
        try {
          await api.post('/import-stock', requestPayload, {
            headers: { 'Idempotency-Key': requestKey },
          })
          pendingPayloadsRef.current.delete(it.id)
        } catch (postErr) {
          const status = postErr?.response?.status
          if (status >= 400 && status < 500 && status !== 409) {
            pendingPayloadsRef.current.delete(it.id)
          }
          throw postErr
        }
        savedIds.add(it.id)
        savedCountRef.current += 1
        hasSavedAnyRef.current = true
      }
      onSaved(savedCountRef.current)
    } catch (err) {
      if (savedIds.size > 0) {
        setItems((prev) => prev.filter((it) => !savedIds.has(it.id)))
      }
      const errMsg = err?.response?.data?.error || 'Failed to save one or more items.'
      const totalSaved = savedCountRef.current
      const savedWord = totalSaved === 1 ? 'item' : 'items'
      const suffix = totalSaved > 0 ? ` (${totalSaved} ${savedWord} already saved; remaining kept for retry.)` : ''
      setError(`${errMsg}${suffix}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(15, 23, 42, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <dialog
        ref={dialogRef}
        open
        aria-modal="true"
        aria-label="Upload Supplier Bill"
        style={{
          position: 'relative',
          margin: 0,
          width: '100%',
          maxWidth: parsed ? 980 : 520,
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 12,
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.18)',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 20px',
            borderBottom: '1px solid #e2e8f0',
          }}
        >
          <div>
            <div style={{ fontSize: '0.98rem', fontWeight: 600, color: '#0f172a' }}>
              Upload Supplier Bill
            </div>
            <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: 2 }}>
              Extract supplier &amp; item details automatically — just fill in Selling Price and save.
            </div>
          </div>
          <button
            type="button"
            className="attio-btn"
            style={{ width: 30, height: 30, padding: 0, justifyContent: 'center' }}
            onClick={handleClose}
            disabled={saving}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {error && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid #fecaca',
                background: '#fef2f2',
                color: '#b91c1c',
                fontSize: '0.8rem',
              }}
            >
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span style={{ flex: 1 }}>{error}</span>
              {!parsed && lastFile && !parsing && (
                <button
                  type="button"
                  className="attio-btn"
                  style={{ height: 26, fontSize: '0.74rem', padding: '0 8px' }}
                  onClick={() => handleFile(lastFile)}
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {!parsed && (
            <div
              style={{
                border: '1.5px dashed #bfdbfe',
                background: '#f8fafc',
                borderRadius: 10,
                padding: '32px 20px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                style={{ display: 'none' }}
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
              {parsing ? (
                <div style={{ width: '100%', maxWidth: 340, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <style>{'@keyframes wsBillSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }'}</style>
                  <Loader2 size={28} style={{ color: '#2563eb', animation: 'wsBillSpin 0.85s linear infinite' }} />
                  <div style={{ fontSize: '0.88rem', fontWeight: 600, color: '#0f172a' }}>
                    Reading {fileName}...
                  </div>
                  <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: '#475569' }}>
                      <span>{parseStage || 'Extracting details...'}</span>
                      <span style={{ fontWeight: 600, color: '#2563eb', fontVariantNumeric: 'tabular-nums' }}>{parseProgress}%</span>
                    </div>
                    <div style={{ width: '100%', height: 6, background: '#e2e8f0', borderRadius: 999, overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${parseProgress}%`,
                          height: '100%',
                          background: '#2563eb',
                          borderRadius: 999,
                          transition: 'width 0.3s ease',
                        }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <FileUp size={26} style={{ color: '#2563eb' }} />
                  <div style={{ fontSize: '0.88rem', fontWeight: 600, color: '#0f172a' }}>
                    Choose a supplier bill photo or PDF
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                    Supports JPG, PNG, WebP, and PDF up to 10 MB
                  </div>
                  <button
                    type="button"
                    className="attio-btn attio-btn-primary"
                    style={{ marginTop: 4 }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Select Bill File
                  </button>
                </>
              )}
            </div>
          )}

          {parsed && (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '8px 12px',
                  borderRadius: 8,
                  border: '1px solid #bfdbfe',
                  background: '#eff6ff',
                  fontSize: '0.78rem',
                  color: '#1e3a8a',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={14} style={{ color: '#2563eb' }} />
                  <span>
                    Extracted from <strong>{fileName}</strong>
                    {invoiceMeta.invoice_number ? ` · Bill #${invoiceMeta.invoice_number}` : ''}
                    {invoiceMeta.invoice_date ? ` · ${invoiceMeta.invoice_date}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="attio-btn"
                  style={{ height: 26, fontSize: '0.74rem', padding: '0 8px' }}
                  disabled={saving}
                  onClick={() => {
                    if (saving) return
                    setParsed(false)
                    setError('')
                    if (fileInputRef.current) fileInputRef.current.value = ''
                  }}
                >
                  Change File
                </button>
              </div>

              <fieldset
                disabled={saving}
                style={{ border: 'none', padding: 0, margin: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
              >
                <div
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: 8,
                    padding: 14,
                    background: '#ffffff',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#0f172a' }}>
                    Supplier Details
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1.2fr 1fr', gap: 10 }}>
                    <label style={LABEL_STYLE}>
                      <span>Supplier Name</span>
                      <input
                        style={INPUT_STYLE}
                        value={supplier.buyer_name}
                        onChange={(e) => setSupplier((p) => ({ ...p, buyer_name: e.target.value }))}
                        placeholder="Seller business name"
                      />
                    </label>
                    <label style={LABEL_STYLE}>
                      <span>GSTIN</span>
                      <input
                        style={INPUT_STYLE}
                        value={supplier.gstin}
                        onChange={(e) => setSupplier((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
                        placeholder="15-digit GSTIN"
                      />
                    </label>
                    <label style={LABEL_STYLE}>
                      <span>Phone</span>
                      <input
                        style={INPUT_STYLE}
                        value={supplier.buyer_phone}
                        onChange={(e) => setSupplier((p) => ({ ...p, buyer_phone: e.target.value }))}
                        placeholder="Mobile / Tel"
                      />
                    </label>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                    <label style={LABEL_STYLE}>
                      <span>City</span>
                      <input
                        style={INPUT_STYLE}
                        value={supplier.buyer_city}
                        onChange={(e) => setSupplier((p) => ({ ...p, buyer_city: e.target.value }))}
                        placeholder="City"
                      />
                    </label>
                    <label style={LABEL_STYLE}>
                      <span>State</span>
                      <input
                        style={INPUT_STYLE}
                        value={supplier.buyer_state}
                        onChange={(e) => setSupplier((p) => ({ ...p, buyer_state: e.target.value }))}
                        placeholder="State"
                      />
                    </label>
                    <label style={LABEL_STYLE}>
                      <span>Import Status</span>
                      <select
                        style={INPUT_STYLE}
                        value={status}
                        onChange={(e) => setStatus(e.target.value)}
                      >
                        <option value="active">Active</option>
                        <option value="pending">Pending</option>
                      </select>
                    </label>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {items.map((it, idx) => {
                    const qtyNum = Number.parseFloat(it.stock) || 0
                    const rawBwNum = Number.parseFloat(it.package_quantity)
                    const bwNum = Number.isFinite(rawBwNum) && rawBwNum > 0 ? rawBwNum : 1
                    const buyNum = Number.parseFloat(it.buying_price) || 0
                    const rawPcNum = Number.parseFloat(it.price_covers)
                    const hasCovers = Number.isFinite(rawPcNum) && rawPcNum > 0
                    const taxPct = Number.parseFloat(it.tax_rate) || 0
                    const baseUnit = String(it.unit || '').trim() || 'unit'
                    const packName = String(it.unit_name || '').trim()
                    const packSingular = packName.replace(/s$/i, '') || 'Pack'
                    const isBag = Boolean(packName) && isContainerUomName(packName)
                    let pcNum = 1
                    if (hasCovers) pcNum = rawPcNum
                    else if (isBag) pcNum = bwNum
                    const totalBaseQty = isBag ? qtyNum * bwNum : qtyNum
                    // Match backend POST /import-stock: when Covers > 0, buying_price covers `price_covers` base units;
                    // when Covers is blank/0, buying_price is per container (stockQty * buying_price).
                    const computedCost = hasCovers
                      ? totalBaseQty * (buyNum / rawPcNum)
                      : qtyNum * buyNum
                    const hasQtyInput = it.stock !== '' && it.stock !== null && it.stock !== undefined && Number.isFinite(Number.parseFloat(it.stock))
                    const hasBuyInput = it.buying_price !== '' && it.buying_price !== null && it.buying_price !== undefined && Number.isFinite(Number.parseFloat(it.buying_price))
                    const taxableCost = (hasQtyInput && hasBuyInput)
                      ? computedCost
                      : (Number.parseFloat(it.line_amount) || 0)
                    const gstAmt = (taxableCost * taxPct) / 100
                    const totalWithGst = taxableCost + gstAmt
                    let buyPerUnit = buyNum
                    if (hasCovers) buyPerUnit = buyNum / rawPcNum
                    else if (isBag) buyPerUnit = buyNum / bwNum
                    const sellEntered = Number.parseFloat(it.selling_price)
                    const sellPerUnit = Number.isFinite(sellEntered) && pcNum > 0 ? sellEntered / pcNum : null
                    const fmtMoney = (v) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                    return (
                      <div
                        key={it.id}
                        style={{
                          border: '1px solid #e2e8f0',
                          borderRadius: 8,
                          padding: 14,
                          background: '#ffffff',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 8, borderBottom: '1px solid #f1f5f9', gap: 12, flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#0f172a' }}>
                              Item {idx + 1}
                            </span>
                            {qtyNum > 0 && (
                              <span style={{ fontSize: '0.73rem', color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 999, padding: '2px 8px', fontWeight: 500 }}>
                                {isBag
                                  ? `${qtyNum} ${packName} × ${bwNum} ${baseUnit} = ${totalBaseQty} ${baseUnit}`
                                  : `${qtyNum} ${baseUnit}`}
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            {taxableCost > 0 && (
                              <span style={{ fontSize: '0.74rem', color: '#475569', fontVariantNumeric: 'tabular-nums' }}>
                                Taxable: <strong style={{ color: '#0f172a' }}>₹{fmtMoney(taxableCost)}</strong>
                                {taxPct > 0 && (
                                  <> + GST ({taxPct}%): <strong style={{ color: '#0f172a' }}>₹{fmtMoney(gstAmt)}</strong> = <strong style={{ color: '#1d4ed8' }}>₹{fmtMoney(totalWithGst)}</strong></>
                                )}
                              </span>
                            )}
                            <button
                              type="button"
                              className="ws-chat-history-delete-btn"
                              style={{ height: 28, width: 28, justifyContent: 'center' }}
                              onClick={() => removeItem(idx)}
                              title="Remove item"
                              aria-label="Remove item"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 2fr) minmax(110px, 1fr) minmax(100px, 1fr) 84px 80px 84px', gap: 10 }}>
                          <label style={LABEL_STYLE}>
                            <span>Product Name</span>
                            <input
                              style={INPUT_STYLE}
                              value={it.name}
                              onChange={(e) => updateItem(idx, 'name', e.target.value)}
                              placeholder="Product name"
                            />
                          </label>
                          <label style={LABEL_STYLE}>
                            <span>HSN/SAC</span>
                            <input
                              style={INPUT_STYLE}
                              value={it.official_hsn}
                              onChange={(e) => updateItem(idx, 'official_hsn', e.target.value)}
                              placeholder="HSN/SAC"
                            />
                          </label>
                          <label style={LABEL_STYLE}>
                            <span>Category</span>
                            <input
                              style={INPUT_STYLE}
                              value={it.category}
                              onChange={(e) => updateItem(idx, 'category', e.target.value)}
                              placeholder="Category"
                            />
                          </label>
                          <label style={LABEL_STYLE}>
                            <span>Qty ({packName || baseUnit})</span>
                            <input
                              type="number"
                              style={INPUT_STYLE}
                              value={it.stock}
                              onChange={(e) => updateItem(idx, 'stock', e.target.value)}
                            />
                          </label>
                          <label style={LABEL_STYLE}>
                            <span>Base Unit</span>
                            <input
                              style={INPUT_STYLE}
                              value={it.unit}
                              onChange={(e) => updateItem(idx, 'unit', e.target.value)}
                            />
                          </label>
                          <label style={LABEL_STYLE}>
                            <span>Per {packSingular} ({baseUnit})</span>
                            <input
                              type="number"
                              style={INPUT_STYLE}
                              value={it.package_quantity}
                              onChange={(e) => updateItem(idx, 'package_quantity', e.target.value)}
                            />
                          </label>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.1fr 0.9fr 0.75fr 1.4fr', gap: 10 }}>
                          <label style={LABEL_STYLE}>
                            <span>Pack Unit (UOM)</span>
                            <input
                              style={INPUT_STYLE}
                              value={it.unit_name}
                              onChange={(e) => updateItem(idx, 'unit_name', e.target.value)}
                              placeholder="Pack unit"
                            />
                          </label>
                          <label style={LABEL_STYLE}>
                            <span>Buying Rate (₹)</span>
                            <input
                              type="number"
                              style={INPUT_STYLE}
                              value={it.buying_price}
                              onChange={(e) => updateItem(idx, 'buying_price', e.target.value)}
                            />
                            {buyNum > 0 && pcNum > 0 && (
                              <span style={{ fontSize: '0.68rem', color: '#64748b' }}>
                                ₹{fmtMoney(buyPerUnit)} / {baseUnit}
                              </span>
                            )}
                          </label>
                          <label style={LABEL_STYLE}>
                            <span>Price Covers ({baseUnit})</span>
                            <input
                              type="number"
                              style={INPUT_STYLE}
                              value={it.price_covers}
                              onChange={(e) => updateItem(idx, 'price_covers', e.target.value)}
                              placeholder="1"
                            />
                          </label>
                          <label style={LABEL_STYLE}>
                            <span>GST (%)</span>
                            <input
                              type="number"
                              style={INPUT_STYLE}
                              value={it.tax_rate}
                              onChange={(e) => updateItem(idx, 'tax_rate', e.target.value)}
                              placeholder="0"
                            />
                          </label>
                          <label style={{ ...LABEL_STYLE, fontWeight: 600, color: '#1d4ed8' }}>
                            <span>Selling Price (₹ per {pcNum} {baseUnit}) *</span>
                            <input
                              type="number"
                              value={it.selling_price}
                              onChange={(e) => updateItem(idx, 'selling_price', e.target.value)}
                              placeholder="Enter selling price"
                              style={{
                                ...INPUT_STYLE,
                                border: '1.5px solid #2563eb',
                                background: '#eff6ff',
                                fontWeight: 600,
                              }}
                            />
                            {sellPerUnit !== null && sellPerUnit > 0 && (
                              <span style={{ fontSize: '0.68rem', color: '#1d4ed8', fontWeight: 500 }}>
                                ₹{fmtMoney(sellPerUnit)} / {baseUnit}
                                {isBag ? ` · ₹${fmtMoney(sellPerUnit * bwNum)} / ${packSingular}` : ''}
                              </span>
                            )}
                          </label>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {invoiceMeta.grand_total > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 14px',
                      borderRadius: 8,
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      fontSize: '0.78rem',
                      color: '#334155',
                    }}
                  >
                    <span>Invoice Total (from uploaded bill, incl. GST &amp; round off)</span>
                    <strong style={{ color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
                      ₹{Number(invoiceMeta.grand_total).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </strong>
                  </div>
                )}

                <div>
                  <button
                    type="button"
                    className="attio-btn"
                    onClick={() => setItems((prev) => [...prev, createEmptyItem()])}
                  >
                    <Plus size={13} /> Add Row
                  </button>
                </div>
              </fieldset>
            </>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 20px',
            borderTop: '1px solid #e2e8f0',
            background: '#f8fafc',
          }}
        >
          <button type="button" className="attio-btn" onClick={handleClose} disabled={saving}>
            Cancel
          </button>
          {parsed && (
            <button
              type="button"
              className="attio-btn attio-btn-primary"
              onClick={handleSave}
              disabled={saving || items.length === 0}
            >
              {saving ? <Loader2 size={13} className="ws-spin" /> : null}
              {(() => {
                if (saving) return 'Saving...'
                const label = items.length === 1 ? 'Item' : 'Items'
                return `Save ${items.length} ${label}`
              })()}
            </button>
          )}
        </div>
      </dialog>
    </div>
  )
}
