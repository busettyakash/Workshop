export const REPORT_DAY_OPTIONS = [
  'Last 7 days',
  'Last 30 days',
  'Last 3 months',
  'Last 6 months',
  'This year',
  'All time',
  'Custom date'
]

export function formatReportINR(val) {
  const num = Number(val) || 0
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function formatCompactINR(val) {
  const num = Number(val) || 0
  if (Math.abs(num) >= 10000000) return `₹${(num / 10000000).toFixed(2)}Cr`
  if (Math.abs(num) >= 100000) return `₹${(num / 100000).toFixed(1)}L`
  if (Math.abs(num) >= 1000) return `₹${(num / 1000).toFixed(1)}K`
  return `₹${Math.round(num).toLocaleString('en-IN')}`
}

export function formatCurrencyINR(val) {
  return formatReportINR(val)
}

export function formatDateIST(d) {
  if (!d) return '—'
  let s = String(d).trim()
  if (!s.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
    s = s.replace(' ', 'T') + 'Z'
  }
  const parsed = new Date(s)
  const validDate = Number.isNaN(parsed.getTime()) ? new Date(d) : parsed
  if (Number.isNaN(validDate.getTime())) return '—'
  return validDate.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
}

export function buildPageNumbers(page, totalPages) {
  const pages = []
  if (totalPages <= 5) {
    for (let i = 1; i <= totalPages; i++) pages.push(i)
  } else if (page <= 3) {
    pages.push(1, 2, 3, '...', totalPages)
  } else if (page >= totalPages - 2) {
    pages.push(1, '...', totalPages - 2, totalPages - 1, totalPages)
  } else {
    pages.push(1, '...', page, '...', totalPages)
  }
  return pages
}
