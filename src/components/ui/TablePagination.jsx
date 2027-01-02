import React from 'react'

function buildDefaultPageNumbers(page, totalPages) {
  const pages = []
  if (totalPages <= 5) {
    for (let i = 1; i <= totalPages; i++) pages.push(i)
  } else if (page <= 2) {
    pages.push(1, 2, 3, '...', totalPages)
  } else if (page >= totalPages - 1) {
    pages.push(1, '...', totalPages - 2, totalPages - 1, totalPages)
  } else {
    pages.push(1, '...', page - 1, page, page + 1, '...', totalPages)
  }
  return pages
}

/**
 * Standardized Attio-style Table Pagination component
 * Used across Products, People, Billing, Paid, Unpaid, ImportStock, etc.
 */
export default function TablePagination({ page, setPage, total, limit, getPageNumbers, totalPages }) {
  if (total === undefined || total === null) return null

  const resolvedTotalPages = totalPages || Math.ceil(total / Math.max(limit || 1, 1)) || 1
  const pageList = typeof getPageNumbers === 'function'
    ? getPageNumbers()
    : buildDefaultPageNumbers(page, resolvedTotalPages)

  return (
    <div className="attio-pagination" style={{ marginTop: 'auto' }}>
      <div style={{ fontSize: '0.8125rem', color: '#6b7280' }}>
        Showing <span style={{ fontWeight: 600, color: '#111827' }}>{total === 0 ? 0 : (page - 1) * limit + 1}</span> to{' '}
        <span style={{ fontWeight: 600, color: '#111827' }}>{Math.min(page * limit, total)}</span> of{' '}
        <span style={{ fontWeight: 600, color: '#111827' }}>{total}</span> entries
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
          className="attio-page-btn"
          aria-label="Previous page"
        >
          &lt;
        </button>
        {pageList.map((p, idx) => {
          if (p === '...') {
            const dotKey = idx < 3 ? 'dots-start' : 'dots-end'
            return (
              <span key={dotKey} style={{ color: '#9ca3af', padding: '0 4px', fontSize: '0.8125rem' }}>
                ...
              </span>
            )
          }
          return (
            <button
              key={p}
              type="button"
              onClick={() => setPage(p)}
              className={`attio-page-btn ${page === p ? 'active' : ''}`}
            >
              {p}
            </button>
          )
        })}
        <button
          type="button"
          disabled={page >= resolvedTotalPages}
          onClick={() => setPage(page + 1)}
          className="attio-page-btn"
          aria-label="Next page"
        >
          &gt;
        </button>
      </div>
    </div>
  )
}
