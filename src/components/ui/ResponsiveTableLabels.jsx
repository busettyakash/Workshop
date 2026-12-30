import { useEffect } from 'react'

// Copy each column header to the cells below it. On phones the CSS uses this
// label to show every row as a readable card.
function applyTableLabels() {
  const tables = document.querySelectorAll('table.attio-table.ws-mobile-cards')
  tables.forEach((table) => {
    const headers = Array.from(table.querySelectorAll('thead th'), th => th.textContent.trim())
    if (headers.length === 0) return
    table.querySelectorAll('tbody tr').forEach((row) => {
      Array.from(row.children).forEach((cell, index) => {
        if (cell.tagName !== 'TD') return
        const label = headers[index] || ''
        if (label) {
          if (cell.getAttribute('data-label') !== label) cell.setAttribute('data-label', label)
        } else if (cell.hasAttribute('data-label')) {
          cell.removeAttribute('data-label')
        }
      })
    })
  })
}

export default function ResponsiveTableLabels() {
  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px)')
    let timer = 0
    const schedule = () => {
      if (!media.matches) return
      clearTimeout(timer)
      timer = window.setTimeout(applyTableLabels, 60)
    }
    schedule()
    media.addEventListener('change', schedule)
    const root = document.getElementById('root') || document.body
    const observer = new MutationObserver(schedule)
    observer.observe(root, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      media.removeEventListener('change', schedule)
      clearTimeout(timer)
    }
  }, [])

  return null
}