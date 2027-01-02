import React, { useState, useEffect, useRef, useMemo } from 'react'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import {
  BillingIcon,
  BalanceWalletIcon,
  FilledClockIcon,
  FilledTrendIcon,
  FilledReceiptIcon,
} from '../../components/icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import {
  Plus,
  Trash2, Check, Eye, Upload, Ban,
  FileText, Star, X, ArrowUpDown, Copy, Share2, Loader2
} from 'lucide-react'
import { downloadPdfBlob, renderHtmlToA4PdfBlob } from '../../utils/htmlPdfDownload'
import { getAvatarColor, getSingleLetter, getPillStyle } from '../../utils/tableHelpers'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import './BillPreview.css'
import ConfirmModal from '../../components/ui/ConfirmModal'
import DatePicker from '../../components/ui/DatePicker'
import LogoLoader from '../../components/ui/LogoLoader'
import TablePagination from '../../components/ui/TablePagination'
import BillPreview from './BillPreview'
import EditIconButton from '../../components/ui/EditIconButton'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ListLayoutToggle from '../../components/ui/ListLayoutToggle'
import DOMPurify from 'dompurify'
import { renderCustomBillTemplate, getManualTemplateFields } from '../../utils/billTemplateRenderer'
import { useNavigate, useLocation } from 'react-router'
import { usePermissions, getFirstAccessibleRoute } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'
import { getBillingPreferences, getCachedBillingView, setCachedBillingView } from '../../utils/billingPreferences'

const STATUS_MAP = {
  paid: { bg: '#dcfce7', text: '#166534', label: 'Paid' },
  unpaid: { bg: '#fef3c7', text: '#92400e', label: 'Pending' },
  cancelled: { bg: '#fee2e2', text: '#991b1b', label: 'Cancelled' },
}

const NEXT_SORT = {
  '': 'id_asc',
  id_asc: 'id_desc',
  id_desc: 'amount_asc',
  amount_asc: 'amount_desc',
  amount_desc: ''
}

const SORT_LABELS = {
  id_asc: 'ID Asc',
  id_desc: 'ID Desc',
  amount_asc: 'Min Amt',
  amount_desc: 'Max Amt'
}

function formatLocalYmd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getTodayYmd() {
  return formatLocalYmd(new Date())
}

function getOffsetYmd(daysAgo) {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  return formatLocalYmd(d)
}

function getActiveDatePreset({ filterDate, filterStartDate, filterEndDate, todayStr, last7Start, thisMonthStart }) {
  if (filterDate === todayStr && !filterStartDate && !filterEndDate) return 'today'
  if (!filterDate && filterStartDate === last7Start && filterEndDate === todayStr) return '7d'
  if (!filterDate && filterStartDate === thisMonthStart && filterEndDate === todayStr) return 'month'
  if (!filterDate && !filterStartDate && !filterEndDate) return 'all'
  if (filterStartDate || filterEndDate) return 'custom'
  return 'other'
}

function prettifyField(key) {
  return String(key)
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, c => c.toUpperCase())
}

function getBillGstInfo(bill) {
  const rate = Number.parseFloat(bill.effective_tax_rate ?? bill.tax_rate ?? 0) || 0
  const amt = Number.parseFloat(bill.effective_tax_amount ?? bill.tax_amount ?? 0) || 0
  const isGst = Boolean(bill.is_gst_bill) || rate > 0 || amt > 0
  let label = 'Non-GST'
  if (isGst) {
    label = rate > 0 ? `GST ${rate}%` : 'GST'
  }
  return { isGst, label }
}

function getBillingPeriodBadgeLabel({ filterDate, filterStartDate, filterEndDate, todayStr, formatDate }) {
  if (filterStartDate && filterEndDate) {
    return `${formatDate(filterStartDate)} – ${formatDate(filterEndDate)}`
  }
  if (filterStartDate) {
    return `From ${formatDate(filterStartDate)}`
  }
  if (filterEndDate) {
    return `Until ${formatDate(filterEndDate)}`
  }
  if (filterDate) {
    return filterDate === todayStr ? 'Today' : formatDate(filterDate)
  }
  return 'All Dates'
}

function getGstFilterBadgeLabel(filterGstType) {
  if (filterGstType === 'gst') return 'GST Bills'
  if (filterGstType === 'non_gst') return 'Non-GST Bills'
  return ''
}

function renderSourceBadge(orderMatch, quoteMatch) {
  if (orderMatch) {
    return (
      <span style={{ color: '#2563eb', fontWeight: 700, fontSize: '0.78rem', fontFamily: 'monospace' }}>
        {orderMatch}
      </span>
    )
  }
  if (quoteMatch) {
    return (
      <span style={{ color: '#475569', fontWeight: 600, fontSize: '0.78rem', fontFamily: 'monospace' }}>
        {quoteMatch}
      </span>
    )
  }
  return (
    <span style={{ color: '#94a3b8', fontSize: '0.78rem', fontWeight: 500 }}>
      Direct Bill
    </span>
  )
}

function buildRealPreviewData(bill, shopInfo) {
  if (!bill) return null
  const billingPrefs = getBillingPreferences()
  const fmtCurrency = (v) => `${billingPrefs.currencyGlyph}${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  let parsedItems = []
  try {
    const raw = bill.line_items || bill.items || []
    parsedItems = typeof raw === 'string' ? JSON.parse(raw) : (raw || [])
    if (!Array.isArray(parsedItems)) parsedItems = []
  } catch {
    parsedItems = []
  }
  const totalNum = Number(bill.amount || 0)
  const taxNum = Number(bill.effective_tax_amount ?? bill.tax_amount ?? 0)
  const discountNum = Number(bill.discount || 0)
  const itemDiscountNum = parsedItems.reduce((sum, li) => sum + (Number(li?.discount) || 0), 0)
  const totalDiscountNum = Math.max(discountNum, itemDiscountNum)
  const subtotalNum = Math.max(0, totalNum - taxNum)

  return {
    shopName: shopInfo?.shopName || bill.shop_name || '',
    shopGstin: shopInfo?.gstin || bill.shop_gstin || '',
    shopPhone: shopInfo?.phone || bill.shop_phone || '',
    shopEmail: shopInfo?.email || bill.shop_email || '',
    shopAddress: shopInfo?.address || bill.shop_address || '',
    invoiceId: bill.bill_number || `INV-${String(bill.id || '').padStart(5, '0')}`,
    orderNumber: bill.order_number || '',
    date: bill.created_at ? new Date(bill.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }) : '',
    dueDate: bill.due_date ? new Date(bill.due_date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }) : '',
    terms: bill.due_date ? `Due ${new Date(bill.due_date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}` : (billingPrefs.paymentTerms || ''),
    paymentTerms: bill.payment_terms || billingPrefs.paymentTerms || '',
    status: String(bill.status || 'issued').toUpperCase(),
    customerId: bill.customer_id ? String(bill.customer_id) : '',
    customerName: bill.customer_name || '',
    customerCompany: bill.customer_company || '',
    customerPhone: bill.customer_phone || '',
    customerEmail: bill.customer_email || '',
    customerAddress: bill.customer_address || '',
    customerCity: bill.customer_city || '',
    customerState: bill.customer_state || '',
    customerPincode: bill.customer_pincode || '',
    customerGstin: bill.customer_gstin || '',
    subtotal: fmtCurrency(subtotalNum),
    grossSubtotal: fmtCurrency(subtotalNum + discountNum),
    discount: fmtCurrency(discountNum),
    totalDiscount: totalDiscountNum > 0.01 ? fmtCurrency(totalDiscountNum) : '',
    otherAmount: discountNum > 0.01 ? `- ${fmtCurrency(discountNum)}` : fmtCurrency(0),
    taxRate: `${Number(bill.effective_tax_rate ?? bill.tax_rate ?? 0)}%`,
    cgst: fmtCurrency(taxNum / 2),
    sgst: fmtCurrency(taxNum / 2),
    igst: fmtCurrency(0),
    taxAmount: fmtCurrency(taxNum),
    total: fmtCurrency(totalNum),
    notes: bill.notes || billingPrefs.footerNote || '',
    customFields: (() => {
      const raw = bill.template_fields
      if (!raw) return {}
      if (typeof raw === 'string') {
        try { return JSON.parse(raw) || {} } catch { return {} }
      }
      return (typeof raw === 'object' && !Array.isArray(raw)) ? raw : {}
    })(),
    items: parsedItems.map(li => {
      const qty = Number(li.qty || li.quantity || 1)
      const price = Number(li.price || li.rate || 0)
      const lineTotal = Math.max(0, qty * price - Number(li.discount || 0))
      return {
        hsn: li.hsn_code || li.hsn || li.sku || '',
        name: li.name || li.product_name || '',
        description: li.name || li.product_name || '',
        qty,
        unit: li.unit || '',
        qtyDisplay: `${qty} ${li.unit || ''}`.trim(),
        rateFormatted: fmtCurrency(price),
        unitPrice: fmtCurrency(price),
        grossAmount: fmtCurrency(qty * price),
        discountFormatted: Number(li.discount || 0) > 0 ? fmtCurrency(li.discount) : '',
        totalFormatted: fmtCurrency(lineTotal),
        lineTotal: fmtCurrency(lineTotal),
      }
    }),
  }
}

const AI_BILL_TEMPLATE_PROMPT = `I've attached a photo of my bill. First identify its type (tax invoice,
simple bill, estimate, delivery challan, receipt, etc.), paper size and
orientation. Then create an HTML bill template that copies that layout
for my billing app. Build only what the photo shows.

OUTPUT
- One complete HTML file starting with <!DOCTYPE html>, all CSS inside,
  no JavaScript, images or external fonts.
- Match the paper: A4, A5, or 58/80 mm thermal roll. Use A4 portrait if
  unclear. Set @page to suit it.
- After the file, list the placeholders used and anything unreadable.

LAYOUT
- Copy the title, boxes, borders, headings, column order, alignment and
  printed labels. Keep the bill's language.
- Replace all real details with placeholders. Don't invent values.
- Never cut off, hide or overlap text. Long names, units and addresses
  must wrap.
- Empty values must not leave blank lines or stray commas or symbols.
- Must work with 1 item or 30, with page breaks that don't split a row.

PLACEHOLDERS (only for fields on the bill)
{{shopName}} {{shopAddress}} {{shopPhone}} {{shopGstin}} {{shopEmail}}
{{shopState}} {{shopStateCode}}
{{customerName}} {{customerCompany}} {{customerAddress}}
{{customerPhone}} {{customerGstin}} {{customerState}}
{{customerStateCode}}
{{invoiceId}} {{date}} {{orderNumber}} {{orderDate}} {{deliveryDate}}
{{paymentTerms}} {{quoteNumber}} {{vehicleNumber}} {{remarks}}
{{grossSubtotal}} {{totalDiscount}} {{otherAmount}} {{subtotal}}
{{total_taxable_amount}} {{halfTaxRate}} {{cgst}} {{sgst}} {{igst}}
{{taxRate}} {{taxAmount}} {{total}} {{totalQuantity}}
{{amountInWords}} {{taxAmountInWords}}
{{bankName}} {{accountNo}} {{branchName}} {{ifscCode}}
For any other field, create a clearly named one. Never put two that may
hold the same value side by side.

ITEMS
Repeat rows with {{#each items}}...{{/each}}, using only the columns on
the bill: {{index}} {{name}} {{subtext}} {{hsn}} {{qtyDisplay}} {{unit}}
{{price}} {{grossAmount}} {{discountFormatted}} {{taxable_amount}}
{{lineTotal}}
Put {{subtext}} under the name inside {{#if subtext}}.

MATH
- With a separate discount row, item Amount = {{grossAmount}}.
- Without one, item Amount = {{lineTotal}}.
- Never subtract the discount twice.
- Show discount inside {{#if totalDiscount}}.
- Show CGST/SGST, IGST or no tax, exactly as the bill does.`

/* ── Template Manager Modal ──────────────────────────────── */
function TemplateManagerModal({ onClose, previewBill = null, shopInfo = null }) {
  const dispatch = useAppDispatch()
  const fileRef = useRef(null)
  const uploadAbortRef = useRef(null)
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadError, setUploadError] = useState('')
  const [previewTemplate, setPreviewTemplate] = useState(null)
  const [previewLoadingId, setPreviewLoadingId] = useState(null)
  const [templateName, setTemplateName] = useState('')
  const [setAsDefaultOnUpload, setSetAsDefaultOnUpload] = useState(false)
  const [promptCopied, setPromptCopied] = useState(false)

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(AI_BILL_TEMPLATE_PROMPT)
      setPromptCopied(true)
      dispatch(addToast({ message: 'AI prompt copied! Paste it with your bill photo in Claude or any AI tool.', type: 'success' }))
      setTimeout(() => setPromptCopied(false), 2000)
    } catch {
      dispatch(addToast({ message: 'Could not copy automatically. Please select and copy the prompt text.', type: 'error' }))
    }
  }

  useEffect(() => {
    void fetchTemplates()
    return () => {
      uploadAbortRef.current?.abort()
    }
  }, [])

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort()
    uploadAbortRef.current = null
    setUploading(false)
    setUploadProgress(0)
    setUploadError('')
    if (fileRef.current) fileRef.current.value = ''
    dispatch(addToast({ message: 'Template upload cancelled', type: 'info' }))
  }

  const handleCloseModal = () => {
    if (uploading) {
      uploadAbortRef.current?.abort()
    }
    onClose()
  }

  const fetchTemplates = async () => {
    setLoading(true)
    try {
      const res = await api.get('/bill-templates')
      const list = res.data?.data || []
      setTemplates(list)
      return list
    } catch {
      dispatch(addToast({ message: 'Failed to load templates', type: 'error' }))
      return null
    } finally {
      setLoading(false)
    }
  }

  const MAX_SAVED_TEMPLATES = 10

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!/\.(html|htm|hbs)$/i.test(file.name || '')) {
      dispatch(addToast({ message: 'Only HTML or HBS files are supported', type: 'warning' }))
      if (fileRef.current) fileRef.current.value = ''
      return
    }

    const name = templateName.trim() || file.name.replace(/\.(html|htm|hbs)$/i, '')
    const controller = new AbortController()
    uploadAbortRef.current = controller

    setUploadError('')
    setUploading(true)
    setUploadProgress(15)

    try {
      if (templates.length >= MAX_SAVED_TEMPLATES) {
        const refreshed = await fetchTemplates()
        if (controller.signal.aborted) return
        const latestCount = Array.isArray(refreshed) ? refreshed.length : templates.length
        if (latestCount >= MAX_SAVED_TEMPLATES) {
          const msg = `Maximum ${MAX_SAVED_TEMPLATES} saved templates allowed. Delete an existing template first.`
          setUploadError(msg)
          dispatch(addToast({ message: msg, type: 'warning' }))
          return
        }
      }

      setUploadProgress(25)
      const html = await file.text()
      if (controller.signal.aborted) return

      setUploadProgress(40)
      const res = await api.post(
        '/bill-templates',
        { name, html, is_default: setAsDefaultOnUpload },
        {
          timeout: 30000,
          signal: controller.signal,
          onUploadProgress: (evt) => {
            const total = evt.total || html.length || 1
            const mapped = 40 + Math.round(Math.min(1, (evt.loaded || 0) / total) * 55)
            setUploadProgress(prev => Math.max(prev, mapped))
          },
        }
      )
      setUploadProgress(100)
      dispatch(addToast({
        message: setAsDefaultOnUpload ? `Template "${name}" saved & set as default!` : `Template "${name}" saved!`,
        type: 'success',
      }))
      setPreviewTemplate(res.data)
      setTemplateName('')
      setSetAsDefaultOnUpload(false)
      void fetchTemplates()
    } catch (err) {
      if (controller.signal.aborted || isRequestCanceled(err)) {
        return
      }
      const msg = err?.response?.data?.error || err?.message || 'Failed to upload template'
      setUploadError(msg)
      dispatch(addToast({ message: msg, type: 'error' }))
    } finally {
      uploadAbortRef.current = null
      setUploading(false)
      setUploadProgress(0)
      if (fileRef.current) fileRef.current.value = ''
    }
  }


  const handlePreviewSaved = async (tpl) => {
    if (tpl?.html) {
      setPreviewTemplate(tpl)
      return
    }
    setPreviewLoadingId(tpl.id)
    try {
      const res = await api.get(`/bill-templates/${tpl.id}`)
      setPreviewTemplate(res.data)
    } catch {
      dispatch(addToast({ message: 'Failed to load template preview', type: 'error' }))
    } finally {
      setPreviewLoadingId(null)
    }
  }

  const handleSetDefault = async (id) => {
    const prevTemplates = templates
    setTemplates(prev => prev.map(t => ({ ...t, is_default: t.id === id })))
    try {
      await api.patch(`/bill-templates/${id}/set-default`)
      dispatch(addToast({ message: 'Default template updated!', type: 'success' }))
      void fetchTemplates()
    } catch {
      setTemplates(prevTemplates)
      dispatch(addToast({ message: 'Failed to set default', type: 'error' }))
    }
  }

  const handleUsePlatformDefault = async () => {
    const prevTemplates = templates
    setTemplates(prev => prev.map(t => ({ ...t, is_default: false })))
    try {
      await api.patch('/bill-templates/use-platform-default')
      dispatch(addToast({ message: 'Switched back to Workshop Platform Default!', type: 'success' }))
      void fetchTemplates()
    } catch {
      setTemplates(prevTemplates)
      dispatch(addToast({ message: 'Failed to switch to platform default', type: 'error' }))
    }
  }

  const handleDelete = async (id, name) => {
    try {
      await api.delete(`/bill-templates/${id}`)
      if (previewTemplate?.id === id) setPreviewTemplate(null)
      dispatch(addToast({ message: `Template "${name}" deleted`, type: 'info' }))
      void fetchTemplates()
    } catch {
      dispatch(addToast({ message: 'Failed to delete template', type: 'error' }))
    }
  }

  const isPlatformDefault = !templates.some(t => t.is_default)
  const realPreviewData = buildRealPreviewData(previewBill, shopInfo)
  let previewHtml = ''
  if (previewTemplate?.html) {
    if (realPreviewData) {
      previewHtml = renderCustomBillTemplate(previewTemplate.html, realPreviewData)
    } else {
      const isWholeDoc = /<html[\s>]/i.test(previewTemplate.html)
      previewHtml = DOMPurify.sanitize(previewTemplate.html, {
        WHOLE_DOCUMENT: isWholeDoc,
        FORCE_BODY: !isWholeDoc,
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus'],
      })
    }
  }

  return (
    <div className="ws-modal-backdrop" aria-hidden="true" onClick={handleCloseModal} style={{ zIndex: 1100 }}>
      <div className="ws-modal-card" style={{ maxWidth: previewTemplate ? 860 : 600 }} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <div className="ws-modal-header">
          <h3 className="ws-modal-title">Bill Templates</h3>
          <button className="ws-modal-close-x" onClick={handleCloseModal}><X size={16} /></button>
        </div>

        <div className="ws-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* AI Prompt Helper section */}
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.85rem', color: '#1e3a8a' }}>
                  Generate HTML Template from a Bill Photo
                </div>
                <div style={{ fontSize: '0.76rem', color: '#3b82f6', marginTop: 2 }}>
                  Copy this prompt, attach your bill photo in Claude or any AI tool, then upload the returned HTML file below.
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyPrompt}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  borderRadius: 7,
                  border: promptCopied ? '1px solid #86efac' : '1px solid #93c5fd',
                  background: promptCopied ? '#dcfce7' : '#ffffff',
                  color: promptCopied ? '#15803d' : '#1d4ed8',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  flexShrink: 0,
                }}
              >
                {promptCopied ? <Check size={13} /> : <Copy size={13} />}
                {promptCopied ? 'Copied!' : 'Copy Prompt'}
              </button>
            </div>
            <pre
              style={{
                margin: 0,
                padding: '10px 12px',
                background: '#ffffff',
                border: '1px solid #dbeafe',
                borderRadius: 8,
                fontSize: '0.74rem',
                lineHeight: 1.5,
                color: '#334155',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                maxHeight: 165,
                overflowY: 'auto',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              }}
            >
              {AI_BILL_TEMPLATE_PROMPT}
            </pre>
          </div>

          {/* Upload section */}
          <div style={{ background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: 10, padding: 18 }}>
            <div style={{ fontWeight: 600, fontSize: '0.875rem', color: '#111827', marginBottom: 6 }}>
              Upload Custom HTML Template
            </div>
            <p style={{ fontSize: '0.8rem', color: '#6b7280', marginBottom: 12, lineHeight: 1.5 }}>
              Upload an HTML/HBS file as your custom invoice layout. Supported placeholders:{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{shopName}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{invoiceId}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{date}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{customerName}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{{itemsRows}}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{#each items}}...{{/each}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{subtotal}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{taxAmount}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{total}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{amountInWords}}'}</code>.
              Each placeholder shows only if it is in your template.
            </p>
            <p style={{ fontSize: '0.8rem', color: '#6b7280', marginBottom: 12, lineHeight: 1.5 }}>
              Need more fields? Add your own placeholders in the template, like{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{vehicleNumber}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{bankName}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{accountNo}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{ifscCode}}'}</code>,{' '}
              <code style={{ background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{'{{branchName}}'}</code>.
              Then open a bill preview and click <b>Fill Template Fields</b>. You fill only the fields of the active template for that bill.
            </p>
            <input
              type="text"
              placeholder="Template name (optional)"
              value={templateName}
              disabled={uploading}
              onChange={e => setTemplateName(e.target.value)}
              style={{ width: '100%', height: 38, padding: '0 12px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: '0.875rem', fontFamily: 'inherit', outline: 'none', marginBottom: 10, boxSizing: 'border-box' }}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', color: '#475569', marginBottom: 12, cursor: uploading ? 'not-allowed' : 'pointer', userSelect: 'none' }}>
              <input
                type="checkbox"
                checked={setAsDefaultOnUpload}
                disabled={uploading}
                onChange={e => setSetAsDefaultOnUpload(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              {' '}Set this template as active default immediately
            </label>
            <input
              ref={fileRef}
              type="file"
              accept=".html,.htm,.hbs,text/html"
              onChange={handleFileUpload}
              style={{ display: 'none' }}
            />
            {!uploading && (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '8px 16px', background: '#3d68f5', color: '#fff', border: 'none', borderRadius: 8, fontSize: '0.8125rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                <Upload size={14} />
                Choose HTML File &amp; Upload
              </button>
            )}

            {uploading && (
              <div style={{ marginTop: 4, padding: 12, background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <LogoLoader size={20} label="Uploading HTML template" />
                    <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: '#0f172a' }}>
                      Uploading HTML template...
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#2563eb', fontVariantNumeric: 'tabular-nums' }}>
                      {uploadProgress}%
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelUpload}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', border: '1px solid #fecaca', borderRadius: 6, background: '#fef2f2', color: '#dc2626', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                    >
                      <X size={12} /> Cancel
                    </button>
                  </div>
                </div>
                <div style={{ width: '100%', height: 6, background: '#e2e8f0', borderRadius: 999, overflow: 'hidden' }}>
                  <div style={{ width: `${uploadProgress}%`, height: '100%', background: '#3d68f5', borderRadius: 999, transition: 'width 0.25s ease' }} />
                </div>
              </div>
            )}

            {uploadError && !uploading && (
              <div style={{ marginTop: 10, padding: '9px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ fontSize: '0.78rem', color: '#b91c1c', lineHeight: 1.45 }}>{uploadError}</span>
                <button
                  type="button"
                  onClick={() => setUploadError('')}
                  style={{ border: 'none', background: 'transparent', color: '#b91c1c', cursor: 'pointer', padding: 2, flexShrink: 0 }}
                  title="Dismiss"
                >
                  <X size={13} />
                </button>
              </div>
            )}
          </div>

          {previewTemplate && previewHtml && (
            <div style={{ border: '1px solid #cbd5e1', borderRadius: 10, overflow: 'hidden', background: '#fff' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#0f172a' }}>
                  Template Preview — {previewTemplate.name}
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewTemplate(null)}
                  style={{ padding: '4px 10px', border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff', fontSize: '0.75rem', fontWeight: 600, color: '#475569', cursor: 'pointer' }}
                >
                  Hide Preview
                </button>
              </div>
              <div style={{ padding: 12, background: '#f8fafc' }}>
                <iframe
                  title={`Preview ${previewTemplate.name}`}
                  sandbox="allow-same-origin"
                  srcDoc={previewHtml}
                  style={{ width: '100%', height: 420, border: '1px solid #cbd5e1', borderRadius: 6, background: '#fff' }}
                />
              </div>
            </div>
          )}

          {/* Templates list */}
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.875rem', color: '#111827', marginBottom: 8 }}>
              Saved Templates ({templates.length} / {MAX_SAVED_TEMPLATES})
            </div>
            {loading && (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}>
                <LogoLoader size={32} label="Loading saved templates" />
              </div>
            )}
            {!loading && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {/* Platform built-in default card */}
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '10px 14px', border: `1px solid ${isPlatformDefault ? '#bfdbfe' : '#e5e7eb'}`,
                  background: isPlatformDefault ? '#eff6ff' : '#fff', borderRadius: 8
                }}>
                  <FileText size={16} color={isPlatformDefault ? '#3d68f5' : '#9ca3af'} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '0.875rem', fontWeight: 600, color: '#111827' }}>Workshop Default (Built-in Platform)</div>
                    <div style={{ fontSize: '0.75rem', color: '#9ca3af' }}>
                      Standard platform invoice design
                      {isPlatformDefault && <span style={{ marginLeft: 6, color: '#2563eb', fontWeight: 700 }}>· Active Default</span>}
                    </div>
                  </div>
                  {!isPlatformDefault && (
                    <button
                      onClick={handleUsePlatformDefault}
                      style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '5px 10px', border: '1px solid #d1d5db', borderRadius: 6, background: '#fff', fontSize: '0.75rem', fontWeight: 600, color: '#6b7280', cursor: 'pointer', fontFamily: 'inherit' }}
                      title="Use platform default template"
                    >
                      <Star size={12} /> Set Default
                    </button>
                  )}
                </div>

                {templates.length === 0 && (
                  <div style={{ padding: '14px', textAlign: 'center', color: '#9ca3af', fontSize: '0.8125rem', background: '#f9fafb', borderRadius: 8 }}>
                    No custom templates uploaded yet.
                  </div>
                )}

                {templates.map(t => (
                  <div key={t.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '10px 14px', border: `1px solid ${t.is_default ? '#bfdbfe' : '#e5e7eb'}`,
                    background: t.is_default ? '#eff6ff' : '#fff', borderRadius: 8
                  }}>
                    <FileText size={16} color={t.is_default ? '#3d68f5' : '#9ca3af'} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '0.875rem', fontWeight: 600, color: '#111827' }}>{t.name}</div>
                      <div style={{ fontSize: '0.75rem', color: '#9ca3af' }}>
                        {new Date(t.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}
                        {t.is_default && <span style={{ marginLeft: 6, color: '#2563eb', fontWeight: 700 }}>· Active Default</span>}
                      </div>
                    </div>
                    <button
                      onClick={() => handlePreviewSaved(t)}
                      disabled={previewLoadingId === t.id}
                      style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '5px 9px', border: '1px solid #d1d5db', borderRadius: 6, background: '#fff', fontSize: '0.75rem', fontWeight: 600, color: '#475569', cursor: 'pointer', fontFamily: 'inherit' }}
                      title="Preview template"
                    >
                      <Eye size={12} /> {previewLoadingId === t.id ? '...' : 'Preview'}
                    </button>
                    {!t.is_default && (
                      <button
                        onClick={() => handleSetDefault(t.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '5px 10px', border: '1px solid #d1d5db', borderRadius: 6, background: '#fff', fontSize: '0.75rem', fontWeight: 600, color: '#6b7280', cursor: 'pointer', fontFamily: 'inherit' }}
                        title="Set as default"
                      >
                        <Star size={12} /> Set Default
                      </button>
                    )}
                    <button
                      onClick={() => handleDelete(t.id, t.name)}
                      style={{ display: 'flex', alignItems: 'center', padding: 6, border: 'none', borderRadius: 6, background: '#fee2e2', color: '#b91c1c', cursor: 'pointer' }}
                      title="Delete template"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="ws-modal-footer">
          <button className="ws-modal-btn ws-modal-btn--primary" onClick={handleCloseModal}>Done</button>
        </div>
      </div>
    </div>
  )
}

/* ── Main Billing Page ────────────────────────────────────── */
export default function Billing() {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const navigate = useNavigate()
  const location = useLocation()
  const refreshToken = location.state?.refresh || null
  const [refreshSeq, setRefreshSeq] = useState(0)

  const { canRead, canCreate, canEdit, canDelete } = usePermissions('billing')

  const billingColumns = React.useMemo(() => [
    { key: 'invoice_id', label: 'Invoice ID', dragLabel: 'Invoice ID' },
    { key: 'source', label: 'Quote / Order #', dragLabel: 'Quote / Order #' },
    { key: 'customer', label: 'Customer', dragLabel: 'Customer' },
    { key: 'created_by', label: 'Created By', dragLabel: 'Created By' },
    { key: 'total', label: 'Total', dragLabel: 'Total' },
    { key: 'invoice_date', label: 'Invoice Date', dragLabel: 'Invoice Date' },
    { key: 'due_date', label: 'Due Date', dragLabel: 'Due Date' },
    { key: 'status', label: 'Status', dragLabel: 'Status' },
  ], [])
  const { orderedColumns: orderedBillingCols, getHeaderDragProps } = useColumnReorder('billing', billingColumns)

  const initialCached = getCachedBillingView()
  const cachedView = initialCached?.date === getTodayYmd() ? initialCached : null
  const [bills, setBills] = useState(() => cachedView?.bills || [])
  const [summary, setSummary] = useState(() => cachedView?.summary || {
    revenue: 0,
    unpaidAmount: 0,
    gstAmount: 0,
    nonGstAmount: 0,
    count: 0,
    pending: 0,
    paid: 0,
    gstCount: 0,
    nonGstCount: 0
  })
  const [loading, setLoading] = useState(() => !cachedView)
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null, displayId: '' })
  const [previewBill, setPreviewBill] = useState(null)
  const [previewDetailReady, setPreviewDetailReady] = useState(false)
  const [previewDetailError, setPreviewDetailError] = useState('')
  const previewRequestSeqRef = useRef(0)
  const previewBillRef = useRef(null)
  useEffect(() => {
    previewBillRef.current = previewBill
  }, [previewBill])
  const [templateFieldsBill, setTemplateFieldsBill] = useState(null)
  const [templateFieldsTemplate, setTemplateFieldsTemplate] = useState(null)
  const [sharingBillId, setSharingBillId] = useState(null)
  const [cancellingId, setCancellingId] = useState(null)
  const [confirmCancel, setConfirmCancel] = useState({ isOpen: false, bill: null, displayId: '' })
  const defaultTemplateCacheRef = useRef({ loaded: false, html: null, ts: 0 })
  const [templateFieldsValues, setTemplateFieldsValues] = useState({})
  const [templateFieldsSaving, setTemplateFieldsSaving] = useState(false)
  const [templateFieldsError, setTemplateFieldsError] = useState('')
  const [templateFieldsZoom, setTemplateFieldsZoom] = useState(null)
  const [templateFieldsFitScale, setTemplateFieldsFitScale] = useState(0.6)
  const templateFieldsPreviewRef = useRef(null)
  const [showTemplates, setShowTemplates] = useState(false)
  const [shopInfo, setShopInfo] = useState({ shopName: '', gstin: '', phone: '', address: '' })

  const [page, setPage] = useState(1)
  const [limit] = useState(20) // fixed limit to remove dropdown
  const [total, setTotal] = useState(() => cachedView?.total || 0)

  const todayStr = getTodayYmd()
  const last7Start = getOffsetYmd(6)
  const thisMonthStart = `${todayStr.slice(0, 8)}01`

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('') // '' (default), 'id_asc', 'id_desc', 'amount_asc', 'amount_desc'
  const [filterStatus, setFilterStatus] = useState('all') // default all
  const [filterGstType, setFilterGstType] = useState('all') // 'all' | 'gst' | 'non_gst'
  const [filterDate, setFilterDate] = useState(todayStr) // default to today
  const [filterStartDate, setFilterStartDate] = useState('')
  const [filterEndDate, setFilterEndDate] = useState('')
  const [selectedIds, setSelectedIds] = useState([])
  const fetchRequestRef = useRef(0)
  const abortControllerRef = useRef(null)

  const handleSelectToday = () => {
    setFilterStartDate('')
    setFilterEndDate('')
    setFilterDate(todayStr)
    setPage(1)
  }

  const handleStartDateChange = (val) => {
    setFilterStartDate(val)
    setFilterDate('')
    setPage(1)
  }

  const handleEndDateChange = (val) => {
    setFilterEndDate(val)
    setFilterDate('')
    setPage(1)
  }

  const isAllSelected = bills.length > 0 && selectedIds.length === bills.length
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(bills.map(b => b.id))
    } else {
      setSelectedIds([])
    }
  }

  const handleSelectRow = (id) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    )
  }

  const totalPages = Math.ceil(total / limit) || 1
  const getPageNumbers = () => {
    const pages = []
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i)
    } else {
      if (page <= 2) {
        pages.push(1, 2, 3, '...', totalPages)
      } else if (page >= totalPages - 1) {
        pages.push(1, '...', totalPages - 2, totalPages - 1, totalPages)
      } else {
        pages.push(1, '...', page - 1, page, page + 1, '...', totalPages)
      }
    }
    return pages
  }

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return
    }
    dispatch(setActiveNav('Billing'))
    const controller = new AbortController()
    abortControllerRef.current?.abort()
    abortControllerRef.current = controller
    void fetchData(page, controller.signal)
    // Load shop info from sessionStorage + live profile fallback
    const syncShopInfo = () => {
      try {
        const u = JSON.parse(sessionStorage.getItem('ws_user') || '{}')
        const ws = JSON.parse(localStorage.getItem('ws_workspace_settings') || '{}')
        const merged = {
          shopName: u.shopName || ws.shopName || '',
          gstin: u.gstin || ws.gstin || '',
          phone: u.phone || ws.phone || '',
          address: u.address || ws.address || ''
        }
        setShopInfo(merged)
        return merged
      } catch {
        return { shopName: '', gstin: '', phone: '', address: '' }
      }
    }
    const localShop = syncShopInfo()
    if (!localShop.address || !localShop.shopName || !localShop.gstin) {
      api.get('/auth/profile', { signal: controller.signal })
        .then(res => {
          if (res.data) {
            setShopInfo(prev => ({
              shopName: res.data.shopName || prev.shopName || '',
              gstin: res.data.gstin || prev.gstin || '',
              phone: res.data.phone || prev.phone || '',
              address: res.data.address || prev.address || ''
            }))
          }
        })
        .catch(() => { })
    }
    const onWorkspaceUpdate = () => { syncShopInfo() }
    window.addEventListener('workspace_updated', onWorkspaceUpdate)
    return () => {
      controller.abort()
      window.removeEventListener('workspace_updated', onWorkspaceUpdate)
    }
  }, [dispatch, page, debouncedSearch, sort, filterStatus, filterGstType, filterDate, filterStartDate, filterEndDate, canRead, refreshToken, refreshSeq])

  const fetchData = async (currentPage = page, signal = null) => {
    const requestId = fetchRequestRef.current + 1
    fetchRequestRef.current = requestId
    setLoading(bills.length === 0)
    try {
      const statusParam = filterStatus === 'all' ? '' : filterStatus
      const gstParam = filterGstType === 'all' ? '' : filterGstType
      const queryParams = new URLSearchParams()
      queryParams.set('page', currentPage)
      queryParams.set('limit', limit)
      if (statusParam) queryParams.set('status', statusParam)
      if (gstParam) queryParams.set('gstType', gstParam)
      if (debouncedSearch.trim()) queryParams.set('search', debouncedSearch.trim())
      if (sort) queryParams.set('sort', sort)
      if (filterDate) {
        queryParams.set('date', filterDate)
      } else {
        if (filterStartDate) queryParams.set('startDate', filterStartDate)
        if (filterEndDate) queryParams.set('endDate', filterEndDate)
      }

      const summaryParams = new URLSearchParams()
      if (gstParam) summaryParams.set('gstType', gstParam)
      if (filterDate) {
        summaryParams.set('date', filterDate)
      } else {
        if (filterStartDate) summaryParams.set('startDate', filterStartDate)
        if (filterEndDate) summaryParams.set('endDate', filterEndDate)
      }
      if (debouncedSearch.trim()) summaryParams.set('search', debouncedSearch.trim())

      if (refreshToken || refreshSeq > 0) {
        const bust = refreshSeq > 0 ? `${Date.now()}-${refreshSeq}` : String(refreshToken)
        queryParams.set('_t', bust)
        summaryParams.set('_t', bust)
      }

      const [billsRes, summaryRes] = await Promise.all([
        api.get(`/billing?${queryParams.toString()}`, { signal }),
        api.get(`/billing/summary?${summaryParams.toString()}`, { signal })
      ])
      if (requestId !== fetchRequestRef.current) return
      const nextBills = billsRes.data?.data || []
      const nextTotal = billsRes.data?.total || 0
      setBills(nextBills)
      setTotal(nextTotal)
      let rev = 0, unpaidAmt = 0, gstAmt = 0, nonGstAmt = 0
      let totalCount = 0, pendingCount = 0, paidCount = 0, gstCnt = 0, nonGstCnt = 0
      summaryRes.data?.forEach(s => {
        const val = Number.parseFloat(s.total) || 0
        const cnt = Number.parseInt(s.count, 10) || 0
        const isCancelledRow = String(s.status || '').toLowerCase() === 'cancelled'
        if (!isCancelledRow) {
          gstAmt += Number.parseFloat(s.gst_total) || 0
          nonGstAmt += Number.parseFloat(s.non_gst_total) || 0
          gstCnt += Number.parseInt(s.gst_count, 10) || 0
          nonGstCnt += Number.parseInt(s.non_gst_count, 10) || 0
        }
        totalCount += cnt
        if (s.status === 'paid') { rev += val; paidCount += cnt }
        else if (s.status === 'unpaid') { unpaidAmt += val; pendingCount += cnt }
      })
      const nextSummary = {
        revenue: rev,
        unpaidAmount: unpaidAmt,
        gstAmount: gstAmt,
        nonGstAmount: nonGstAmt,
        count: totalCount,
        pending: pendingCount,
        paid: paidCount,
        gstCount: gstCnt,
        nonGstCount: nonGstCnt
      }
      setSummary(nextSummary)

      const isDefaultView = currentPage === 1 && !debouncedSearch.trim() && !sort &&
        filterStatus === 'all' && filterGstType === 'all' &&
        !filterStartDate && !filterEndDate && filterDate === getTodayYmd()
      if (isDefaultView) {
        setCachedBillingView({ date: filterDate, bills: nextBills, total: nextTotal, summary: nextSummary })
      }
    } catch (err) {
      if (requestId !== fetchRequestRef.current || isRequestCanceled(err)) return
      dispatch(addToast({ message: 'Failed to load billing details', type: 'error' }))
    } finally {
      if (requestId === fetchRequestRef.current) setLoading(false)
    }
  }

  const handleMarkPaid = async (id) => {
    const prevBills = bills
    const prevSummary = summary
    const targetBill = bills.find(b => b.id === id)
    setBills(prev => (
      filterStatus === 'unpaid'
        ? prev.filter(b => b.id !== id)
        : prev.map(b => b.id === id ? { ...b, status: 'paid' } : b)
    ))
    if (targetBill && targetBill.status !== 'paid') {
      const amt = Number.parseFloat(targetBill.amount || 0)
      setSummary(prev => ({
        ...prev,
        revenue: (prev.revenue || 0) + amt,
        unpaidAmount: Math.max(0, (prev.unpaidAmount || 0) - amt),
        paid: (prev.paid || 0) + 1,
        pending: Math.max(0, (prev.pending || 0) - 1),
      }))
    }
    try {
      await api.patch(`/billing/${id}/pay`)
      dispatch(addToast({ message: 'Bill marked as Paid', type: 'success' }))
      void fetchData()
    } catch {
      setBills(prevBills)
      setSummary(prevSummary)
      dispatch(addToast({ message: 'Failed to update bill', type: 'error' }))
    }
  }

  const handlePreview = async (bill) => {
    const requestId = previewRequestSeqRef.current + 1
    previewRequestSeqRef.current = requestId
    // Open preview immediately with row data so the UI responds on click;
    // keep printing disabled until full bill details hydrate successfully.
    setPreviewDetailReady(false)
    setPreviewDetailError('')
    setPreviewBill(bill)
    if (!bill?.id) return
    try {
      const res = await api.get(`/billing/${bill.id}`)
      if (requestId !== previewRequestSeqRef.current) return
      if (res?.data) {
        setPreviewBill(res.data)
        setPreviewDetailReady(true)
        setPreviewDetailError('')
      } else {
        setPreviewDetailError('Unable to load full bill details.')
      }
    } catch {
      if (requestId !== previewRequestSeqRef.current) return
      setPreviewDetailError('Failed to load full bill details. Please retry.')
    }
  }

  const handleCancelBill = (billToCancel) => {
    const id = billToCancel?.id
    if (!id || cancellingId === id) return
    const displayId = billToCancel.bill_number || `INV-${String(id).padStart(5, '0')}`
    setConfirmCancel({ isOpen: true, bill: billToCancel, displayId })
  }

  const handleConfirmCancel = async () => {
    const billToCancel = confirmCancel.bill
    const id = billToCancel?.id
    setConfirmCancel({ isOpen: false, bill: null, displayId: '' })
    if (!id || cancellingId === id) return
    setCancellingId(id)
    try {
      const res = await api.patch(`/billing/${id}/cancel`)
      setBills(prev => prev.map(b => (b.id === id ? { ...b, status: 'cancelled' } : b)))
      const currentPreview = previewBillRef.current
      if (currentPreview && currentPreview.id === id) {
        previewRequestSeqRef.current += 1
        const updatedBill = { ...currentPreview, status: 'cancelled' }
        setPreviewBill(updatedBill)
        void handlePreview(updatedBill)
      }
      dispatch(addToast({ message: res.data?.message || 'Bill cancelled and stock restored.', type: 'success' }))
      setRefreshSeq(s => s + 1)
    } catch (err) {
      dispatch(addToast({ message: err?.response?.data?.error || 'Failed to cancel bill', type: 'error' }))
    } finally {
      setCancellingId(null)
    }
  }

  const handleClosePreview = () => {
    previewRequestSeqRef.current += 1
    setPreviewBill(null)
    setPreviewDetailReady(false)
    setPreviewDetailError('')
  }

  const handleOpenTemplateFields = async (bill) => {
    try {
      const res = await api.get('/bill-templates/default/active')
      const tpl = res.data
      if (!tpl?.html) {
        dispatch(addToast({ message: 'Set a default template first in Template Manager', type: 'warning' }))
        return
      }
      const previewData = buildRealPreviewData(bill, shopInfo)
      const fields = getManualTemplateFields(tpl.html, previewData)
      if (!fields.length) {
        dispatch(addToast({ message: 'This template has no fields that need input. All fields are already filled from bill, customer, shop or calculations.', type: 'info' }))
        return
      }
      setTemplateFieldsTemplate(tpl?.html || null)
      const raw = bill.template_fields
      let existing = {}
      if (typeof raw === 'string') {
        try { existing = JSON.parse(raw) || {} } catch { existing = {} }
      } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        existing = raw
      }
      const values = {}
      for (const f of fields) values[f] = existing[f] ?? ''
      setTemplateFieldsBill(bill)
      setTemplateFieldsValues(values)
      setTemplateFieldsZoom(null)
    } catch {
      dispatch(addToast({ message: 'Failed to load template', type: 'error' }))
    }
  }

  const handleSaveTemplateFields = async () => {
    if (!templateFieldsBill) return
    setTemplateFieldsSaving(true)
    setTemplateFieldsError('')
    try {
      await api.patch(`/billing/${templateFieldsBill.id}/template-fields`, { template_fields: templateFieldsValues })
      setBills(prev => prev.map(b => b.id === templateFieldsBill.id ? { ...b, template_fields: templateFieldsValues } : b))
      setTemplateFieldsBill(null)
      setTemplateFieldsTemplate(null)
      dispatch(addToast({ message: 'Template fields saved', type: 'success' }))
    } catch {
      setTemplateFieldsError('Failed to save template fields')
    } finally {
      setTemplateFieldsSaving(false)
    }
  }

  const handleConfirmDelete = async () => {
    const { id, displayId } = confirmDelete
    setConfirmDelete({ isOpen: false, id: null, displayId: '' })
    try {
      const res = await api.delete(`/billing/${id}`)
      const deletedNum = res.data?.bill_number || displayId || `INV-${String(id).padStart(5, '0')}`
      window.dispatchEvent(new Event('ws_billing_changed'))
      dispatch(addToast({ message: `Invoice ${deletedNum} deleted successfully`, type: 'success' }))
      void fetchData()
    } catch {
      dispatch(addToast({ message: 'Failed to delete bill', type: 'error' }))
    }
  }

  const formatCurrency = (val) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.parseFloat(val) || 0)

  const formatDate = (d) => {
    if (!d) return '—'
    let s = String(d).trim()
    if (!s.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
      s = s.replace(' ', 'T') + 'Z'
    }
    const parsed = new Date(s)
    const validDate = Number.isNaN(parsed.getTime()) ? new Date(d) : parsed
    return validDate.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
  }

  const periodBadgeLabel = getBillingPeriodBadgeLabel({ filterDate, filterStartDate, filterEndDate, todayStr, formatDate })
  const gstBadgeText = getGstFilterBadgeLabel(filterGstType)
  const activePreset = getActiveDatePreset({ filterDate, filterStartDate, filterEndDate, todayStr, last7Start, thisMonthStart })

  const debouncedTemplateFieldsValues = useDebouncedValue(templateFieldsValues, 300)
  const templateFieldsPreviewData = useMemo(
    () => (templateFieldsBill ? buildRealPreviewData(templateFieldsBill, shopInfo) : null),
    [templateFieldsBill, shopInfo]
  )
  const templateFieldsPreviewHtml = useMemo(
    () => ((templateFieldsTemplate && templateFieldsPreviewData)
      ? renderCustomBillTemplate(templateFieldsTemplate, { ...templateFieldsPreviewData, customFields: debouncedTemplateFieldsValues })
      : ''),
    [templateFieldsTemplate, templateFieldsPreviewData, debouncedTemplateFieldsValues]
  )
  const templateFieldKeysStr = Object.keys(templateFieldsValues).join('\0')
  const templateFieldItems = useMemo(
    () => (templateFieldKeysStr ? templateFieldKeysStr.split('\0') : []).map(key => ({
      key,
      label: prettifyField(key),
      type: /date/i.test(key) ? 'date' : 'text',
    })),
    [templateFieldKeysStr]
  )

  useEffect(() => {
    if (!templateFieldsBill) return
    const el = templateFieldsPreviewRef.current
    if (!el) return
    const update = () => {
      const w = el.clientWidth || 1
      const scale = Math.min(1, Math.max(0.3, (w - 40) / 794))
      setTemplateFieldsFitScale(scale)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [templateFieldsBill])

  const buildFallbackInvoiceHtml = (detail, invNum) => {
    const rawItems = Array.isArray(detail.items) ? detail.items : (() => {
      try { return JSON.parse(detail.items || '[]') } catch { return [] }
    })()
    const esc = (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    const money = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    const rowsHtml = rawItems.map((it) => {
      const qty = Number.parseFloat(it.qty ?? it.quantity ?? 1) || 1
      const rate = Number.parseFloat(it.price ?? it.rate ?? 0) || 0
      const lineTotal = Math.max(0, qty * rate - (Number.parseFloat(it.discount || 0) || 0))
      return `<tr><td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;">${esc(it.name || it.product_name || 'Item')}</td><td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">${qty}</td><td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">${money(rate)}</td><td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;">${money(lineTotal)}</td></tr>`
    }).join('')
    const statusRaw = String(detail.status || 'unpaid').toLowerCase()
    let statusLabel = 'Pending'
    if (statusRaw === 'paid') statusLabel = 'Paid'
    else if (statusRaw === 'cancelled') statusLabel = 'Cancelled'
    const shopGstinLine = shopInfo?.gstin ? `<div style="font-size:12px;color:#475569;margin-top:4px;">GSTIN: ${esc(shopInfo.gstin)}</div>` : ''
    const shopAddressLine = shopInfo?.address ? `<div style="font-size:12px;color:#475569;margin-top:2px;">${esc(shopInfo.address)}</div>` : ''
    const shopPhoneLine = shopInfo?.phone ? `<div style="font-size:12px;color:#475569;margin-top:2px;">${esc(shopInfo.phone)}</div>` : ''
    const custGstinLine = detail.customer_gstin ? `<div style="font-size:12px;color:#475569;">GSTIN: ${esc(detail.customer_gstin)}</div>` : ''
    const custPhoneLine = detail.customer_phone ? `<div style="font-size:12px;color:#475569;">${esc(detail.customer_phone)}</div>` : ''
    const discountRow = Number(detail.discount || 0) > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;"><span>Discount</span><span>-${money(detail.discount)}</span></div>` : ''
    const taxRow = Number(detail.tax_amount || 0) > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;"><span>Tax (${Number(detail.tax_rate || 0)}%)</span><span>${money(detail.tax_amount)}</span></div>` : ''
    const notesBlock = detail.notes ? `<div style="margin-top:24px;font-size:12px;color:#475569;"><strong>Notes:</strong> ${esc(detail.notes)}</div>` : ''
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:Inter,Arial,sans-serif;color:#0f172a;padding:32px;background:#fff;margin:0}table{width:100%;border-collapse:collapse;margin-top:20px}th{text-align:left;font-size:12px;color:#64748b;padding:8px;border-bottom:2px solid #cbd5e1;text-transform:uppercase}</style></head><body><div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:16px;"><div><h1 style="margin:0;font-size:22px;">${esc(shopInfo?.shopName || 'Invoice')}</h1>${shopGstinLine}${shopAddressLine}${shopPhoneLine}</div><div style="text-align:right;"><div style="font-size:18px;font-weight:700;">${esc(invNum)}</div><div style="font-size:12px;color:#475569;margin-top:4px;">Date: ${esc(formatDate(detail.created_at))}</div><div style="font-size:12px;font-weight:600;margin-top:4px;">Status: ${esc(statusLabel)}</div></div></div><div style="margin-top:18px;font-size:13px;"><div style="color:#64748b;font-size:11px;text-transform:uppercase;margin-bottom:4px;">Bill To</div><div style="font-weight:600;">${esc(detail.customer_name || 'General Customer')}</div>${custGstinLine}${custPhoneLine}</div><table><thead><tr><th>Item</th><th style="text-align:right;">Qty</th><th style="text-align:right;">Rate</th><th style="text-align:right;">Amount</th></tr></thead><tbody>${rowsHtml}</tbody></table><div style="margin-top:20px;display:flex;justify-content:flex-end;"><div style="width:240px;font-size:13px;">${discountRow}${taxRow}<div style="display:flex;justify-content:space-between;padding:8px 0;border-top:2px solid #0f172a;font-size:16px;font-weight:700;"><span>Total</span><span>${money(detail.amount)}</span></div></div></div>${notesBlock}</body></html>`
  }

  const handleShareBill = async (bill) => {
    if (sharingBillId) return
    const invNum = bill.bill_number || (bill.id ? `INV-${String(bill.id).padStart(5, '0')}` : 'Invoice')
    const safeFileName = `${String(invNum).replace(/[^a-zA-Z0-9._-]+/g, '_')}.pdf`
    setSharingBillId(bill.id)

    try {
      const now = Date.now()
      const cacheFresh = defaultTemplateCacheRef.current.loaded && (now - defaultTemplateCacheRef.current.ts) < 300000
      const hasInlineItems = Array.isArray(bill.items) && bill.items.length > 0
      const [detailRes, tplRes] = await Promise.all([
        hasInlineItems ? Promise.resolve({ data: bill }) : api.get(`/billing/${bill.id}`).catch(() => ({ data: bill })),
        cacheFresh
          ? Promise.resolve({ data: { html: defaultTemplateCacheRef.current.html } })
          : api.get('/bill-templates/default/active').catch(() => ({ data: null })),
      ])
      const detail = detailRes?.data || bill
      const tpl = tplRes?.data?.template || tplRes?.data || null
      if (!cacheFresh) {
        defaultTemplateCacheRef.current = { loaded: true, html: tpl?.html || null, ts: now }
      }
      const html = tpl?.html
        ? renderCustomBillTemplate(tpl.html, buildRealPreviewData(detail, shopInfo))
        : buildFallbackInvoiceHtml(detail, invNum)

      const pdfBlob = await renderHtmlToA4PdfBlob(html, { fast: true })
      const pdfFile = new File([pdfBlob], safeFileName, { type: 'application/pdf' })

      if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [pdfFile] })) {
        await navigator.share({
          files: [pdfFile],
          title: `Invoice ${invNum}`,
        })
        return
      }

      downloadPdfBlob(pdfBlob, safeFileName)
      dispatch(addToast({ message: `${safeFileName} downloaded — attach to share`, type: 'success' }))
    } catch (err) {
      if (err?.name === 'AbortError') return
      dispatch(addToast({ message: 'Failed to generate invoice PDF', type: 'error' }))
    } finally {
      setSharingBillId(null)
    }
  }

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar />
        <main className="ws-dash-body">
          <div className="attio-products-container">
            {/* Top Toolbar */}
            <div className="ws-unified-page-header">
              <div className="ws-unified-header-left" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="ws-unified-header-title">Billing</span>
                <span className="ws-unified-header-badge">{total} invoices</span>
                <span className="attio-badge attio-badge-blue" style={{ fontSize: '0.72rem', padding: '2px 8px' }}>
                  {periodBadgeLabel}
                </span>
                {gstBadgeText && (
                  <span className="attio-badge" style={{ fontSize: '0.72rem', padding: '2px 8px', background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1' }}>
                    {gstBadgeText}
                  </span>
                )}
              </div>
              <div className="ws-unified-header-actions">
                <ExpandableSearch
                  placeholder="Search bills..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                />

                <ListLayoutToggle />

                {/* Sort button */}
                <button
                  className="attio-btn"
                  onClick={() => {
                    setSort(prev => NEXT_SORT[prev] || 'id_asc');
                    setPage(1);
                  }}
                  style={{
                    background: sort ? '#f1f5f9' : '#ffffff',
                    borderColor: sort ? '#0f172a' : '#cbd5e1',
                    fontWeight: sort ? 600 : 500
                  }}
                >
                  <ArrowUpDown size={13} />
                  Sort{SORT_LABELS[sort] ? ` ${SORT_LABELS[sort]}` : ''}
                </button>

                <button
                  className="attio-btn"
                  onClick={() => setShowTemplates(true)}
                  title="Manage bill templates"
                >
                  <FileText size={13} /> Templates
                </button>

                {canCreate && (
                  <button className="attio-btn attio-btn-primary" onClick={() => navigate('/billing/new')}>
                    <Plus size={13} style={{ marginRight: '4px' }} /> New Bill
                  </button>
                )}
              </div>
            </div>

            {/* Stats */}
            <div className="ws-stats-grid ws-bill-stats" style={{ marginBottom: 20 }}>
              {[
                { label: 'Paid Amount', value: formatCurrency(summary.revenue), icon: <BalanceWalletIcon size={18} />, change: `${summary.paid} paid ${summary.paid === 1 ? 'bill' : 'bills'}` },
                { label: 'Unpaid Amount', value: formatCurrency(summary.unpaidAmount), icon: <FilledClockIcon size={18} />, change: `${summary.pending} unpaid ${summary.pending === 1 ? 'bill' : 'bills'}` },
                { label: 'GST Amount', value: formatCurrency(summary.gstAmount), icon: <FilledTrendIcon size={18} />, change: `${summary.gstCount} GST ${summary.gstCount === 1 ? 'bill' : 'bills'}` },
                { label: 'Non-GST Amount', value: formatCurrency(summary.nonGstAmount), icon: <FilledReceiptIcon size={18} />, change: `${summary.nonGstCount} Non-GST ${summary.nonGstCount === 1 ? 'bill' : 'bills'}` },
              ].map(s => (
                <div className="ws-stat-card" key={s.label}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div className="ws-stat-card-label">{s.label}</div>
                    {s.icon}
                  </div>
                  <div className="ws-stat-card-value">{s.value}</div>
                  <div className="ws-stat-card-change up">{s.change}</div>
                </div>
              ))}
            </div>

            {/* Bill Type (GST / Non-GST) + Custom Dates Quick Bar */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              marginBottom: 12
            }}>
              {/* GST Bill / Non-GST Bill Switcher + Status */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  background: '#f5f5f5',
                  border: '1px solid #e5e7eb',
                  borderRadius: 8,
                  padding: 2,
                  gap: 2
                }}>
                  {[
                    { key: 'all', label: 'All Bills' },
                    { key: 'gst', label: 'GST Bill' },
                    { key: 'non_gst', label: 'Non-GST Bill' }
                  ].map(tab => {
                    const isActive = filterGstType === tab.key
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => { setFilterGstType(tab.key); setPage(1); }}
                        style={{
                          height: 26,
                          padding: '0 10px',
                          borderRadius: 6,
                          border: 'none',
                          background: isActive ? '#ffffff' : 'transparent',
                          color: isActive ? '#0f172a' : '#64748b',
                          fontSize: '0.78rem',
                          fontWeight: isActive ? 500 : 400,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          boxShadow: isActive ? '0 1px 2px rgba(15, 23, 42, 0.08), 0 0 0 1px rgba(15, 23, 42, 0.04)' : 'none',
                          transition: 'background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease'
                        }}
                      >
                        {tab.label}
                      </button>
                    )
                  })}
                </div>

                <select
                  aria-label="Filter by bill status"
                  className="attio-select"
                  value={filterStatus}
                  onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }}
                  style={{
                    height: 32,
                    fontSize: '0.78rem',
                    fontWeight: filterStatus === 'all' ? 400 : 500,
                    borderRadius: 8,
                    border: `1px solid ${filterStatus === 'all' ? '#e5e7eb' : '#cbd5e1'}`,
                    background: '#ffffff',
                    color: filterStatus === 'all' ? '#475569' : '#0f172a',
                    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                    padding: '0 10px'
                  }}
                >
                  <option value="all">All Status</option>
                  <option value="paid">Paid</option>
                  <option value="unpaid">Pending</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>

              {/* Quick Date Presets + Custom Dates Range */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap'
              }}>
                {/* Quick Period Switcher */}
                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  background: '#f5f5f5',
                  border: '1px solid #e5e7eb',
                  borderRadius: 8,
                  padding: 2,
                  gap: 2
                }}>
                  {[
                    {
                      key: 'today',
                      label: 'Today',
                      onSelect: handleSelectToday
                    },
                    {
                      key: '7d',
                      label: 'Last 7 Days',
                      onSelect: () => {
                        setFilterDate('')
                        setFilterStartDate(last7Start)
                        setFilterEndDate(todayStr)
                        setPage(1)
                      }
                    },
                    {
                      key: 'month',
                      label: 'This Month',
                      onSelect: () => {
                        setFilterDate('')
                        setFilterStartDate(thisMonthStart)
                        setFilterEndDate(todayStr)
                        setPage(1)
                      }
                    },
                    {
                      key: 'all',
                      label: 'All Dates',
                      onSelect: () => {
                        setFilterDate('')
                        setFilterStartDate('')
                        setFilterEndDate('')
                        setPage(1)
                      }
                    }
                  ].map(preset => {
                    const isActive = activePreset === preset.key
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={preset.onSelect}
                        style={{
                          height: 26,
                          padding: '0 9px',
                          borderRadius: 6,
                          border: 'none',
                          background: isActive ? '#ffffff' : 'transparent',
                          color: isActive ? '#0f172a' : '#64748b',
                          fontSize: '0.76rem',
                          fontWeight: isActive ? 500 : 400,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          boxShadow: isActive ? '0 1px 2px rgba(15, 23, 42, 0.08), 0 0 0 1px rgba(15, 23, 42, 0.04)' : 'none',
                          transition: 'background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease'
                        }}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>

                {/* Clean Single-Surface Custom Date Range */}
                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}>
                  <div style={{ width: 144 }}>
                    <DatePicker
                      id="billing-custom-start"
                      aria-label="Custom start date"
                      value={filterStartDate}
                      max={filterEndDate || undefined}
                      onChange={(_d, isoStr) => handleStartDateChange(isoStr)}
                      placeholder="From date"
                      size="sm"
                    />
                  </div>
                  <span style={{ color: '#cbd5e1', fontSize: '0.8rem', userSelect: 'none' }}>–</span>
                  <div style={{ width: 144 }}>
                    <DatePicker
                      id="billing-custom-end"
                      aria-label="Custom end date"
                      value={filterEndDate}
                      min={filterStartDate || undefined}
                      onChange={(_d, isoStr) => handleEndDateChange(isoStr)}
                      placeholder="To date"
                      size="sm"
                    />
                  </div>
                  {(filterStartDate || filterEndDate) && (
                    <button
                      type="button"
                      onClick={handleSelectToday}
                      title="Reset to Today"
                      style={{
                        width: 20,
                        height: 20,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: 'none',
                        borderRadius: '50%',
                        background: activePreset === 'custom' ? '#dbeafe' : '#f1f5f9',
                        color: activePreset === 'custom' ? '#1d4ed8' : '#64748b',
                        cursor: 'pointer',
                        padding: 0,
                        flexShrink: 0
                      }}
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Table Card Shell */}
            <div className="attio-table-card">

              <div className="attio-table-wrap" style={{ flex: 1 }}>
                {loading && (
                  <LogoLoader className="ws-logo-loader-section" size={36} label="Loading invoices..." showLabel />
                )}
                {!loading && bills.length === 0 && (
                  <div style={{ padding: 40, textAlign: 'center', color: '#9ca3af' }}>
                    No bills generated yet. Click "New Bill" to create one.
                  </div>
                )}
                {!loading && bills.length > 0 && (
                  <table className="attio-table ws-mobile-cards">
                    <thead>
                      <tr>
                        <th style={{ width: 28, textAlign: 'left', paddingLeft: 4 }}>
                          <input
                            type="checkbox"
                            className="attio-chk"
                            checked={isAllSelected}
                            onChange={handleSelectAll}
                          />
                        </th>
                        {orderedBillingCols.map(col => (
                          <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                        ))}
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bills.map(bill => {
                        const name = bill.customer_name || 'General Customer'
                        const isCancelled = String(bill.status || '').toLowerCase() === 'cancelled'
                        let statusLabel = 'Pending'
                        let colors = getPillStyle('Pending')
                        if (isCancelled) {
                          statusLabel = 'Cancelled'
                          colors = { bg: '#fee2e2', text: '#b91c1c', border: '#fecaca' }
                        } else if (bill.status === 'paid') {
                          statusLabel = 'Paid'
                          colors = getPillStyle('Paid')
                        }
                        const isRowSelected = selectedIds.includes(bill.id)
                        const invNum = bill.bill_number || (bill.id ? `INV-${String(bill.id).padStart(5, '0')}` : '—')

                        const orderMatch = bill.order_number || bill.notes?.match(/ORD-\w+/i)?.[0]
                        const quoteMatch = bill.notes?.match(/QT-\w+/i)?.[0]

                        const gstInfo = getBillGstInfo(bill)

                        const renderBillCell = (colKey) => {
                          switch (colKey) {
                            case 'invoice_id':
                              return (
                                <td key={colKey} style={{ fontWeight: 600, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap' }}>
                                    <span>{invNum}</span>
                                    <span style={{
                                      fontSize: '0.65rem',
                                      fontWeight: 600,
                                      padding: '1px 6px',
                                      borderRadius: 999,
                                      whiteSpace: 'nowrap',
                                      background: gstInfo.isGst ? '#eff6ff' : '#f1f5f9',
                                      color: gstInfo.isGst ? '#1d4ed8' : '#475569',
                                      border: `1px solid ${gstInfo.isGst ? '#bfdbfe' : '#e2e8f0'}`
                                    }}>
                                      {gstInfo.label}
                                    </span>
                                  </div>
                                </td>
                              )
                            case 'source':
                              return (
                                <td key={colKey}>
                                  {renderSourceBadge(orderMatch, quoteMatch)}
                                </td>
                              )
                            case 'customer':
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                    <div className="attio-avatar" style={{ background: getAvatarColor(name) }}>
                                      {getSingleLetter(name)}
                                    </div>
                                    <span className="ws-table-name-text">{name}</span>
                                  </div>
                                </td>
                              )
                            case 'created_by':
                              return (
                                <td key={colKey}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                                    <span style={{ fontWeight: 600, fontSize: '0.80rem', color: '#1e293b' }}>
                                      {bill.created_by_name || 'Admin'}
                                    </span>
                                    {(bill.created_by_name || 'Admin').toLowerCase().trim() !== (bill.created_by_role || 'Admin').toLowerCase().trim() && (
                                      <span style={{
                                        fontSize: '0.70rem',
                                        fontWeight: 500,
                                        color: (bill.created_by_role || '').toLowerCase() === 'member' ? '#2563eb' : '#64748b'
                                      }}>
                                        ({(bill.created_by_role || '').toLowerCase() === 'member' ? 'Member' : 'Admin'})
                                      </span>
                                    )}
                                  </div>
                                </td>
                              )
                            case 'total':
                              return <td key={colKey} className="ws-td-price">{formatCurrency(bill.amount)}</td>
                            case 'invoice_date':
                              return <td key={colKey} style={{ color: 'var(--color-text-secondary)', fontSize: '0.8rem' }}>{formatDate(bill.created_at)}</td>
                            case 'due_date':
                              return <td key={colKey} style={{ color: 'var(--color-text-secondary)', fontSize: '0.8rem' }}>{formatDate(bill.due_date)}</td>
                            case 'status':
                              return (
                                <td key={colKey}>
                                  <span className="ws-pill-topic" style={{ background: colors.bg, color: colors.text, borderColor: colors.border }}>
                                    {statusLabel}
                                  </span>
                                </td>
                              )
                            default:
                              return null
                          }
                        }

                        return (
                          <tr key={bill.id} style={{ background: isRowSelected ? '#f0f5ff' : undefined }}>
                            <td style={{ textAlign: 'left', paddingLeft: 4 }}>
                              <input
                                type="checkbox"
                                className="attio-chk"
                                checked={isRowSelected}
                                onChange={() => handleSelectRow(bill.id)}
                              />
                            </td>
                            {orderedBillingCols.map(col => renderBillCell(col.key))}
                            <td>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                                {/* Preview */}
                                <button
                                  className="ws-chat-history-delete-btn"
                                  style={{ color: '#3d68f5', padding: 6, backgroundColor: '#eff6ff' }}
                                  onClick={() => handlePreview(bill)}
                                  title="Preview Invoice"
                                >
                                  <Eye size={13} />
                                </button>
                                {/* Share Invoice PDF */}
                                <button
                                  type="button"
                                  className="ws-chat-history-delete-btn"
                                  style={{ color: '#0284c7', padding: 6, backgroundColor: '#f0f9ff', opacity: sharingBillId === bill.id ? 0.6 : 1 }}
                                  onClick={() => handleShareBill(bill)}
                                  disabled={sharingBillId === bill.id}
                                  title="Share Invoice PDF"
                                  aria-label={`Share invoice ${invNum} PDF`}
                                >
                                  {sharingBillId === bill.id ? <Loader2 size={13} className="ws-chat-loader-spin" /> : <Share2 size={13} />}
                                </button>
                                {/* Fill Template Fields */}
                                <EditIconButton
                                  onClick={() => handleOpenTemplateFields(bill)}
                                  title="Fill Template Fields"
                                />
                                {/* Mark Paid */}
                                {canEdit && bill.status === 'unpaid' && (
                                  <button
                                    className="ws-chat-history-delete-btn"
                                    style={{ color: '#10b981', padding: 6, backgroundColor: '#ecfdf5' }}
                                    onClick={() => handleMarkPaid(bill.id)}
                                    title="Mark as Paid"
                                  >
                                    <Check size={13} />
                                  </button>
                                )}
                                {/* Cancel Bill (restores product stock) */}
                                {canEdit && String(bill.status || '').toLowerCase() !== 'cancelled' && (
                                  <button
                                    type="button"
                                    className="ws-chat-history-delete-btn"
                                    style={{ color: '#b45309', padding: 6, backgroundColor: '#fffbeb', opacity: cancellingId === bill.id ? 0.6 : 1 }}
                                    onClick={() => handleCancelBill(bill)}
                                    disabled={cancellingId === bill.id}
                                    title="Cancel Bill & Restore Stock"
                                    aria-label={`Cancel bill ${invNum}`}
                                  >
                                    {cancellingId === bill.id ? <Loader2 size={13} className="ws-chat-loader-spin" /> : <Ban size={13} />}
                                  </button>
                                )}
                                {/* Delete */}
                                {canDelete && (
                                  <button
                                    className="ws-chat-history-delete-btn"
                                    style={{ padding: 6 }}
                                    onClick={() => setConfirmDelete({ isOpen: true, id: bill.id, displayId: bill.bill_number || `INV-${String(bill.id).padStart(5, '0')}` })}
                                    title="Delete Bill"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <TablePagination
                page={page}
                setPage={setPage}
                total={total}
                limit={limit}
                getPageNumbers={getPageNumbers}
                totalPages={totalPages}
              />
            </div>
          </div>
        </main>
      </div>

      {/* Bill Preview Modal */}
      {previewBill && (
        <BillPreview
          bill={previewBill}
          detailReady={previewDetailReady}
          detailError={previewDetailError}
          onRetryDetail={() => handlePreview(previewBill)}
          type="invoice"
          shopName={shopInfo.shopName}
          shopGstin={shopInfo.gstin}
          shopPhone={shopInfo.phone}
          shopAddress={shopInfo.address}
          onClose={handleClosePreview}
        />
      )}

      {/* Template Fields Full Page */}
      {templateFieldsBill && (
        <div className="ws-dash-layout" style={{ position: 'fixed', inset: 0, zIndex: 2000, background: '#f8fafc', overflow: 'hidden' }}>
          <Sidebar />
          <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`} style={{ height: '100vh', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <Topbar
              breadcrumbs={[
                { label: 'Billing', icon: <BillingIcon size={15} />, onClick: () => { setTemplateFieldsBill(null); setTemplateFieldsTemplate(null) } },
                { label: templateFieldsBill.bill_number || `INV-${String(templateFieldsBill.id).padStart(5, '0')}` },
              ]}
            />
            <main className="ws-dash-body" style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', paddingBottom: 16 }}>
              {/* Standard Workshop Page Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginBottom: 16, flexShrink: 0 }}>
                <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#111827', letterSpacing: '-0.02em', margin: 0 }}>
                  Template Fields
                </h1>
              </div>

              {/* Left: Input Box Card | Right: Live Preview Card */}
              <div style={{ flex: 1, display: 'flex', gap: 20, minHeight: 0, alignItems: 'stretch' }}>
                {/* Left: fields */}
                <div style={{ flex: '0 1 440px', maxWidth: '100%', display: 'flex', flexDirection: 'column', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, overflow: 'hidden', minHeight: 0 }}>
                  <div style={{ padding: '14px 20px', borderBottom: '1px solid #f3f4f6' }}>
                    <p style={{ fontWeight: 600, color: '#111827', fontSize: '0.9375rem', margin: 0 }}>Bill Template Details</p>
                    <p style={{ fontSize: 12.5, color: '#64748b', margin: '2px 0 0' }}>
                      These fields come from your default template and apply to this bill only.
                    </p>
                  </div>
                  <div style={{ flex: 1, overflowY: 'scroll', scrollbarGutter: 'stable', padding: '16px 20px' }}>
                    <div className="tf-fields-grid" style={{ display: 'grid', gap: 12 }}>
                      {templateFieldItems.map(item => (
                        <label key={item.key} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, fontWeight: 600, color: '#334155' }}>
                          {item.label}
                          <input
                            type={item.type === 'date' ? 'date' : 'text'}
                            value={templateFieldsValues[item.key] ?? ''}
                            onChange={(e) => setTemplateFieldsValues(prev => ({ ...prev, [item.key]: e.target.value }))}
                            placeholder={`Enter ${item.label.toLowerCase()}`}
                            style={{ height: 36, padding: '0 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', outline: 'none', width: '100%', boxSizing: 'border-box' }}
                          />
                        </label>
                      ))}
                    </div>
                    {Object.keys(templateFieldsValues).length === 0 && (
                      <div style={{ color: '#94a3b8', fontSize: 13 }}>No fields need input.</div>
                    )}
                    {templateFieldsError && <div style={{ color: '#dc2626', fontSize: 13, marginTop: 12 }}>{templateFieldsError}</div>}
                  </div>
                  <div style={{ padding: '12px 20px', borderTop: '1px solid #e5e7eb', display: 'flex', justifyContent: 'flex-end', gap: 10, background: '#fff' }}>
                    <button type="button" onClick={() => { setTemplateFieldsBill(null); setTemplateFieldsTemplate(null) }} style={{ padding: '9px 18px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                      Cancel
                    </button>
                    <button type="button" onClick={handleSaveTemplateFields} disabled={templateFieldsSaving} style={{ padding: '9px 18px', borderRadius: 8, border: 'none', background: '#3d68f5', color: '#fff', fontSize: 13, fontWeight: 600, cursor: templateFieldsSaving ? 'not-allowed' : 'pointer', opacity: templateFieldsSaving ? 0.7 : 1 }}>
                      {templateFieldsSaving ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </div>

                {/* Right: preview */}
                <div ref={templateFieldsPreviewRef} style={{ flex: 1, padding: '14px 20px 20px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, paddingBottom: 10, borderBottom: '1px solid #f3f4f6' }}>
                    <div style={{ fontSize: '0.9375rem', fontWeight: 600, color: '#111827' }}>Preview</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" onClick={() => setTemplateFieldsZoom(z => Math.max(0.3, +((z ?? templateFieldsFitScale) - 0.1).toFixed(2)))} style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontSize: 12 }}>Zoom out</button>
                      <button type="button" onClick={() => setTemplateFieldsZoom(z => Math.min(2, +((z ?? templateFieldsFitScale) + 0.1).toFixed(2)))} style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontSize: 12 }}>Zoom in</button>
                      <button type="button" onClick={() => setTemplateFieldsZoom(templateFieldsFitScale)} style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontSize: 12 }}>Fit page</button>
                    </div>
                  </div>
                  <div style={{ flex: 1, overflow: 'auto', scrollbarGutter: 'stable', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', background: '#f8fafc', borderRadius: 8, padding: 12 }}>
                    {templateFieldsPreviewHtml ? (() => {
                      const scale = templateFieldsZoom ?? templateFieldsFitScale
                      return (
                        <div style={{ width: Math.round(794 * scale), height: Math.round(1123 * scale), position: 'relative', flexShrink: 0, overflow: 'hidden' }}>
                          <div style={{ width: 794, height: 1123, transform: `scale(${scale})`, transformOrigin: 'top left', position: 'absolute', top: 0, left: 0 }}>
                            <iframe
                              title="Template Fields Preview"
                              sandbox="allow-same-origin"
                              srcDoc={templateFieldsPreviewHtml}
                              style={{ width: '100%', height: '100%', border: '1px solid #cbd5e1', borderRadius: 8, background: '#fff' }}
                            />
                          </div>
                        </div>
                      )
                    })() : (
                      <div style={{ color: '#94a3b8', fontSize: 13, alignSelf: 'center' }}>No preview available.</div>
                    )}
                  </div>
                </div>
              </div>
            </main>
          </div>
        </div>
      )}

      {/* Template Manager Modal */}
      {showTemplates && (
        <TemplateManagerModal
          onClose={() => {
            setShowTemplates(false)
            defaultTemplateCacheRef.current = { loaded: false, html: null, ts: 0 }
          }}
          previewBill={bills[0] || null}
          shopInfo={shopInfo}
        />
      )}

      {/* Confirm Cancel */}
      <ConfirmModal
        isOpen={confirmCancel.isOpen}
        title="Cancel Bill"
        message={`Cancel bill ${confirmCancel.displayId} and restore its deducted stock?`}
        confirmLabel="Cancel Bill"
        onConfirm={handleConfirmCancel}
        onCancel={() => setConfirmCancel({ isOpen: false, bill: null, displayId: '' })}
      />

      {/* Confirm Delete */}
      <ConfirmModal
        isOpen={confirmDelete.isOpen}
        title="Delete Bill"
        message={`Are you sure you want to delete bill ${confirmDelete.displayId}?`}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete({ isOpen: false, id: null, displayId: '' })}
      />
    </div>
  )
}
