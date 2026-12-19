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
