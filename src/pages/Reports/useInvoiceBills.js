import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAppDispatch } from '../../redux/hooks'
import { addToast, setActiveNav } from '../../redux/slices/uiSlice'
import api from '../../api/client'
import { isRequestCanceled } from '../../hooks/useDebouncedValue'
import { getFirstAccessibleRoute } from '../../utils/permissionUtils'

export function useInvoiceBills({
  status,
  activeNav,
  canRead,
  limit = 20,
  search = '',
  sort = '',
  loadErrorMessage = 'Failed to load bills',
  deleteSuccessMessage = 'Bill record deleted successfully',
  deleteErrorMessage = 'Failed to delete bill record',
}) {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()

  const [bills, setBills] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [reloadSeq, setReloadSeq] = useState(0)
  const [selectedIds, setSelectedIds] = useState([])
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null, displayId: '' })
  const [workspaceId, setWorkspaceId] = useState(() => sessionStorage.getItem('ws_active_workspace_id') || '')
  const requestSeqRef = useRef(0)

  useEffect(() => {
    const syncWorkspace = () => {
      const nextId = sessionStorage.getItem('ws_active_workspace_id') || ''
      setWorkspaceId((prev) => {
        if (prev === nextId) return prev
        setBills([])
        setTotal(0)
        setSelectedIds([])
        setPage(1)
        return nextId
      })
    }
    window.addEventListener('workspace_updated', syncWorkspace)
    return () => window.removeEventListener('workspace_updated', syncWorkspace)
  }, [])

  const fetchBills = useCallback(async (currentPage, searchQuery, signal = null, expectedWorkspaceId = workspaceId) => {
    const seq = requestSeqRef.current + 1
    requestSeqRef.current = seq
    setLoading(true)
    setError('')
    try {
      const res = await api.get(
        `/billing?status=${encodeURIComponent(status)}&page=${currentPage}&limit=${limit}&search=${encodeURIComponent(searchQuery)}&sort=${encodeURIComponent(sort)}`,
        signal ? { signal } : {}
      )
      const currentWorkspaceId = sessionStorage.getItem('ws_active_workspace_id') || ''
      if (seq !== requestSeqRef.current || currentWorkspaceId !== expectedWorkspaceId) return
      setBills(res.data?.data || [])
      setTotal(res.data?.total || 0)
    } catch (err) {
      if (isRequestCanceled(err)) return
      const currentWorkspaceId = sessionStorage.getItem('ws_active_workspace_id') || ''
      if (seq !== requestSeqRef.current || currentWorkspaceId !== expectedWorkspaceId) return
      console.error(err)
      setBills([])
      setTotal(0)
      setError(loadErrorMessage)
      dispatch(addToast({ message: loadErrorMessage, type: 'error' }))
    } finally {
      if (!signal?.aborted && seq === requestSeqRef.current) setLoading(false)
    }
  }, [dispatch, limit, loadErrorMessage, sort, status, workspaceId])

  useEffect(() => {
    if (!canRead) {
      navigate(getFirstAccessibleRoute(), { replace: true })
      return undefined
    }
    dispatch(setActiveNav(activeNav))
    const controller = new AbortController()
    void fetchBills(page, search, controller.signal, workspaceId)
    return () => controller.abort()
  }, [dispatch, navigate, fetchBills, page, search, canRead, activeNav, reloadSeq, workspaceId])

  const retry = useCallback(() => {
    setError('')
    setReloadSeq((n) => n + 1)
  }, [])

  const handleConfirmDelete = useCallback(async () => {
    const { id } = confirmDelete
    setConfirmDelete({ isOpen: false, id: null, displayId: '' })
    try {
      await api.delete(`/billing/${id}`)
      dispatch(addToast({ message: deleteSuccessMessage, type: 'success' }))
      if (bills.length <= 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1))
      } else {
        setReloadSeq((n) => n + 1)
      }
    } catch (err) {
      console.error(err)
      dispatch(addToast({ message: deleteErrorMessage, type: 'error' }))
    }
  }, [bills.length, confirmDelete, deleteErrorMessage, deleteSuccessMessage, dispatch, page])

  const makeSelectionHandlers = (displayedBills) => {
    const isAllSelected = displayedBills.length > 0 && displayedBills.every((b) => selectedIds.includes(b.id))
    const handleSelectAll = (e) => {
      if (e.target.checked) {
        setSelectedIds((prev) => Array.from(new Set([...prev, ...displayedBills.map((b) => b.id)])))
      } else {
        const visibleIds = new Set(displayedBills.map((b) => b.id))
        setSelectedIds((prev) => prev.filter((id) => !visibleIds.has(id)))
      }
    }
    const handleSelectRow = (id) => {
      setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
    }
    return { isAllSelected, handleSelectAll, handleSelectRow }
  }

  return {
    bills,
    setBills,
    loading,
    error,
    retry,
    page,
    setPage,
    total,
    setReloadSeq,
    selectedIds,
    confirmDelete,
    setConfirmDelete,
    handleConfirmDelete,
    makeSelectionHandlers,
  }
}
