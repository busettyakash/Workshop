import { useState, useEffect, useCallback, useMemo, useRef } from 'react'

function getStorageUserKey() {
  try {
    const raw = sessionStorage.getItem('ws_user')
    if (!raw) return 'anon'
    const parsed = JSON.parse(raw)
    return String(parsed?.id || parsed?.email || 'anon')
  } catch {
    return 'anon'
  }
}

function getStorageKey(tableId) {
  return `ws_col_order:${getStorageUserKey()}:${tableId}`
}

function formatColTitle(label) {
  const raw = String(label || '').trim()
  if (!raw) return ''
  // Convert ALL CAPS headers like "PRODUCT NAME" into Title Case "Product Name"
  if (raw === raw.toUpperCase() && /[A-Z]/.test(raw)) {
    return raw
      .toLowerCase()
      .replace(/(^|\s|\/)\S/g, (ch) => ch.toUpperCase())
  }
  return raw
}

function loadSavedOrder(tableId) {
  try {
    const saved = localStorage.getItem(getStorageKey(tableId))
    if (!saved) return null
    const parsed = JSON.parse(saved)
    return Array.isArray(parsed) ? parsed.map(String) : null
  } catch {
    return null
  }
}

function reconcileOrder(savedOrder, defaultKeys) {
  if (!Array.isArray(savedOrder) || savedOrder.length === 0) {
    return defaultKeys
  }
  const available = new Set(defaultKeys)
  const kept = savedOrder.filter((k) => available.has(k))
  const seen = new Set(kept)
  for (const k of defaultKeys) {
    if (!seen.has(k)) kept.push(k)
  }
  return kept
}

function removeStaleDragGhosts() {
  document.querySelectorAll('.ws-col-drag-ghost').forEach((el) => el.remove())
  document.body.classList.remove('ws-col-dragging-active')
}

function createFloatingDragPill(text, x, y) {
  removeStaleDragGhosts()

  const pill = document.createElement('div')
  pill.className = 'ws-col-drag-ghost'
  pill.style.setProperty('background-color', '#ffffff', 'important')
  pill.style.setProperty('color', '#0f172a', 'important')
  pill.style.border = '1px solid #cbd5e1'
  pill.style.borderRadius = '8px'
  pill.style.padding = '8px 14px'
  pill.style.boxShadow = '0 10px 26px rgba(15, 23, 42, 0.16)'
  pill.style.display = 'inline-flex'
  pill.style.alignItems = 'center'
  pill.style.gap = '8px'
  pill.style.position = 'fixed'
  pill.style.top = '0px'
  pill.style.left = '0px'
  pill.style.pointerEvents = 'none'
  pill.style.zIndex = '99999'

  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', '#334155')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.style.setProperty('stroke', '#334155', 'important')
  svg.style.setProperty('fill', 'none', 'important')
  svg.style.flexShrink = '0'

  const paths = [
    'M12 2v20',
    'M2 12h20',
    'm15 5-3-3-3 3',
    'm15 19-3 3-3-3',
    'm5 9-3 3 3 3',
    'm19 9 3 3-3 3',
  ]
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    svg.appendChild(path)
  }

  const labelSpan = document.createElement('span')
  labelSpan.textContent = text
  labelSpan.style.setProperty('color', '#0f172a', 'important')
  labelSpan.style.fontWeight = '550'

  pill.appendChild(svg)
  pill.appendChild(labelSpan)
  pill.style.transform = `translate3d(${x + 14}px, ${y + 14}px, 0)`
  document.body.appendChild(pill)
  return pill
}

function measureHeaderBounds(headerRow) {
  if (!headerRow?.isConnected) return []
  return Array.from(headerRow.querySelectorAll('th[data-col-key]')).map((cell) => {
    const rect = cell.getBoundingClientRect()
    return {
      key: cell.dataset.colKey,
      left: rect.left,
      right: rect.right,
      center: (rect.left + rect.right) / 2,
    }
  })
}

function resolveTargetColumnKey(cellBounds, clientX) {
  if (!cellBounds.length) return null
  let bestKey = null
  let bestDistance = Infinity

  for (const bound of cellBounds) {
    if (clientX >= bound.left && clientX <= bound.right) {
      return bound.key
    }
    const dist = Math.abs(clientX - bound.center)
    if (dist < bestDistance) {
      bestDistance = dist
      bestKey = bound.key
    }
  }
  return bestKey
}

function preventDefaultEvent(ev) {
  ev.preventDefault()
}

/**
 * Reusable pointer-based hook to drag-and-swap table columns while persisting preference per user.
 * Avoids HTML5 draggable, pointer-capture drops, and cursor shape swaps so the drag cursor and pill stay consistent.
 */
export function useColumnReorder(tableId, columns) {
  const defaultKeys = useMemo(() => columns.map((c) => c.key), [columns])
  const [columnOrder, setColumnOrder] = useState(() =>
    reconcileOrder(loadSavedOrder(tableId), defaultKeys)
  )
  const [draggingKey, setDraggingKey] = useState(null)
  const [dropTargetKey, setDropTargetKey] = useState(null)
  const cleanupRef = useRef(null)

  useEffect(() => {
    setColumnOrder((prev) => {
      const next = reconcileOrder(prev, defaultKeys)
      if (next.length === prev.length && next.every((k, i) => k === prev[i])) {
        return prev
      }
      return next
    })
  }, [defaultKeys])

  useEffect(() => {
    return () => {
      cleanupRef.current?.()
    }
  }, [])

  const orderedColumns = useMemo(() => {
    const colMap = new Map(columns.map((c) => [c.key, c]))
    const result = []
    for (const key of columnOrder) {
      const col = colMap.get(key)
      if (col) result.push(col)
    }
    return result
  }, [columns, columnOrder])

  const swapColumns = useCallback((sourceKey, targetKey) => {
    if (!sourceKey || !targetKey || sourceKey === targetKey) return
    setColumnOrder((prev) => {
      const current = reconcileOrder(prev, defaultKeys)
      const fromIdx = current.indexOf(sourceKey)
      const toIdx = current.indexOf(targetKey)
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return current

      const next = [...current]
      const [moved] = next.splice(fromIdx, 1)
      // Matches the edge indicator: dragging right inserts after target, dragging left inserts before target.
      next.splice(toIdx, 0, moved)

      try {
        localStorage.setItem(getStorageKey(tableId), JSON.stringify(next))
      } catch {
        // Ignore storage quota errors
      }
      return next
    })
  }, [defaultKeys, tableId])

  const handlePointerDown = useCallback((e, col) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (e.target?.closest?.('button, input, select, a, label')) return

    e.preventDefault()
    window.getSelection?.()?.removeAllRanges?.()
    cleanupRef.current?.()

    const headerCell = e.currentTarget
    const headerRow = headerCell?.closest?.('tr')
    if (!headerRow) return

    const activePointerId = e.pointerId
    const startX = e.clientX
    const startY = e.clientY
    const sourceKey = col.key
    const labelText = col.dragLabel || formatColTitle(col.label)

    let activeDrag = false
    let pillEl = null
    let currentTargetKey = null

    setDraggingKey(sourceKey)
    document.body.classList.add('ws-col-dragging-active')

    const teardown = () => {
      window.removeEventListener('pointermove', onPointerMove, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onCancel, true)
      window.removeEventListener('blur', onCancel)
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('selectstart', preventDefaultEvent, true)
      document.removeEventListener('dragstart', preventDefaultEvent, true)
      removeStaleDragGhosts()
      pillEl = null
      setDraggingKey(null)
      setDropTargetKey(null)
      cleanupRef.current = null
    }

    const onPointerMove = (moveEvent) => {
      if (activePointerId !== undefined && moveEvent.pointerId !== activePointerId) return
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY

      if (!activeDrag) {
        if (Math.hypot(dx, dy) < 2) return
        activeDrag = true
        pillEl = createFloatingDragPill(labelText, moveEvent.clientX, moveEvent.clientY)
      }

      if (pillEl) {
        pillEl.style.transform = `translate3d(${moveEvent.clientX + 14}px, ${moveEvent.clientY + 14}px, 0)`
      }

      const cellBounds = measureHeaderBounds(headerRow)
      const hoveredKey = resolveTargetColumnKey(cellBounds, moveEvent.clientX)
      const nextTarget = hoveredKey && hoveredKey !== sourceKey ? hoveredKey : null
      if (nextTarget !== currentTargetKey) {
        currentTargetKey = nextTarget
        setDropTargetKey(nextTarget)
      }
    }

    const onPointerUp = (upEvent) => {
      if (activePointerId !== undefined && upEvent.pointerId !== activePointerId) return
      const dropKey = currentTargetKey
      const didDrag = activeDrag
      teardown()
      if (didDrag && dropKey && dropKey !== sourceKey) {
        swapColumns(sourceKey, dropKey)
      }
    }

    const onCancel = () => {
      teardown()
    }

    const onKeyDown = (keyEvent) => {
      if (keyEvent.key === 'Escape') teardown()
    }

    cleanupRef.current = teardown
    window.addEventListener('pointermove', onPointerMove, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onCancel, true)
    window.addEventListener('blur', onCancel)
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('selectstart', preventDefaultEvent, true)
    document.addEventListener('dragstart', preventDefaultEvent, true)
  }, [swapColumns])

  const resetColumnOrder = useCallback(() => {
    setColumnOrder(defaultKeys)
    try {
      localStorage.removeItem(getStorageKey(tableId))
    } catch {
      // Ignore storage errors
    }
  }, [defaultKeys, tableId])

  const getHeaderDragProps = useCallback((col) => {
    const isDragging = draggingKey === col.key
    const isDropTarget = dropTargetKey === col.key && draggingKey !== col.key
    const fromIdx = draggingKey ? columnOrder.indexOf(draggingKey) : -1
    const toIdx = isDropTarget ? columnOrder.indexOf(col.key) : -1
    let dropSideClass = ''
    if (isDropTarget && fromIdx !== -1 && toIdx !== -1) {
      dropSideClass = fromIdx < toIdx ? 'ws-th-drop-after' : 'ws-th-drop-before'
    }
    return {
      'data-col-key': col.key,
      draggable: false,
      onDragStart: preventDefaultEvent,
      onPointerDown: (e) => handlePointerDown(e, col),
      style: col.headerStyle,
      ...(col.headerTitle ? { title: col.headerTitle } : {}),
      className: [
        col.headerClassName,
        'ws-th-draggable',
        isDragging ? 'ws-th-dragging' : '',
        isDropTarget ? 'ws-th-drop-target' : '',
        dropSideClass,
      ]
        .filter(Boolean)
        .join(' '),
    }
  }, [draggingKey, dropTargetKey, columnOrder, handlePointerDown])

  return {
    orderedColumns,
    getHeaderDragProps,
    draggingKey,
    dropTargetKey,
    resetColumnOrder,
  }
}
