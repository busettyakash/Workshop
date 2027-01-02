import React, { useEffect, useState, useRef, useMemo } from 'react'
import Sidebar from '../../components/layout/Sidebar'
import Topbar from '../../components/layout/Topbar'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen, addToast } from '../../redux/slices/uiSlice'
import { Plus, Filter, ArrowUpDown, Trash2 } from 'lucide-react'
import api from '../../api/client'
import '../Dashboard/Dashboard.css'
import '../Products/Products.css'
import { getAvatarColor, getSingleLetter, getPillStyle } from '../../utils/tableHelpers'
import { useNavigate, useLocation } from 'react-router'
import ConfirmModal from '../../components/ui/ConfirmModal'
import TablePagination from '../../components/ui/TablePagination'
import LogoLoader from '../../components/ui/LogoLoader'
import EditIconButton from '../../components/ui/EditIconButton'
import ExpandableSearch from '../../components/ui/ExpandableSearch'
import ViewSettingsButton from '../../components/ui/ViewSettingsButton'
import ListLayoutToggle from '../../components/ui/ListLayoutToggle'
import FilterRuleBar from '../../components/ui/FilterRuleBar'
import NoFilterMatches from '../../components/ui/NoFilterMatches'
import { applyFilterRules, deriveFilterFields, hasActiveFilterRules } from '../../components/ui/filterRuleUtils'
import { getFirstAccessibleRoute, usePermissions } from '../../utils/permissionUtils'
import { useColumnReorder } from '../../hooks/useColumnReorder'
import { useDebouncedValue, isRequestCanceled } from '../../hooks/useDebouncedValue'

export default function People() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const location = useLocation()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  // Live granular module permissions
  const { canRead, canEdit, canDelete, canCreate } = usePermissions('people')

  const peopleColumns = React.useMemo(() => [
    { key: 'name', label: 'Name', dragLabel: 'Name' },
    { key: 'email', label: 'Email', dragLabel: 'Email' },
    { key: 'phone', label: 'Phone', dragLabel: 'Phone' },
    { key: 'gstin', label: 'GST Number', dragLabel: 'GST Number' },
    { key: 'persona', label: 'Persona', dragLabel: 'Persona' },
    { key: 'status', label: 'Status', dragLabel: 'Status' },
    { key: 'created_by', label: 'Created By', dragLabel: 'Created By' },
  ], [])
  const { orderedColumns: orderedPeopleCols, getHeaderDragProps } = useColumnReorder('people', peopleColumns)

  const [people, setPeople] = useState([])
  const [loading, setLoading] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState({ isOpen: false, id: null, name: '' })

  const [page, setPage] = useState(1)
  const [limit] = useState(20) // fixed limit to remove dropdown
  const [total, setTotal] = useState(0)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [sort, setSort] = useState('') // '' (default), 'name_asc', 'name_desc'
  const [filterPersona, setFilterPersona] = useState('all')
  const [filterStatus, setFilterStatus] = useState('all')
  const [showFilterBar, setShowFilterBar] = useState(false)
  const [filterRules, setFilterRules] = useState([])
  const viewSettingsRef = useRef(null)
  const peopleFilterFields = useMemo(() => {
    const getters = {
      name: (row) => row.name || '',
      email: (row) => row.email || '',
      phone: (row) => row.phone || '',
      gstin: (row) => row.gstin || '',
      persona: (row) => row.persona || 'Lead',
      status: (row) => row.status || '',
      created_by: (row) => row.created_by_name || 'Admin',
    }
    return deriveFilterFields(
      people,
      orderedPeopleCols.map(c => ({
        key: c.key,
        label: c.dragLabel || c.label,
        getValue: getters[c.key],
      })),
    )
  }, [people, orderedPeopleCols])
  const isPeopleFiltered = hasActiveFilterRules(filterRules, peopleFilterFields)
  const displayedPeople = useMemo(
    () => applyFilterRules(people, filterRules, peopleFilterFields),
    [people, filterRules, peopleFilterFields],
  )
  const [selectedIds, setSelectedIds] = useState([])
  const fetchRequestRef = useRef(0)

  const isAllSelected = displayedPeople.length > 0 && displayedPeople.every(p => selectedIds.includes(p.id))
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(prev => Array.from(new Set([...prev, ...displayedPeople.map(p => p.id)])))
    } else {
      const visibleIds = new Set(displayedPeople.map(p => p.id))
      setSelectedIds(prev => prev.filter(id => !visibleIds.has(id)))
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
      return undefined
    }
    dispatch(setActiveNav('People'))
    const controller = new AbortController()
    void fetchPeople(page, debouncedSearch, controller.signal)
    return () => controller.abort()
  }, [dispatch, page, debouncedSearch, sort, filterPersona, filterStatus, location.key, canRead])

    const fetchPeople = async (currentPage = page, searchQuery = debouncedSearch, signal = null) => {
      const requestId = fetchRequestRef.current + 1
      fetchRequestRef.current = requestId
      setLoading(true)
      try {
        const res = await api.get(
          `/people?page=${currentPage}&limit=${limit}&search=${encodeURIComponent(searchQuery)}&sort=${sort}&persona=${filterPersona}&status=${filterStatus}`,
          signal ? { signal } : {}
        )
        if (requestId !== fetchRequestRef.current) return
        setPeople(res.data?.data || [])
        setTotal(res.data?.total || 0)
      } catch (err) {
        if (isRequestCanceled(err) || requestId !== fetchRequestRef.current) return
        dispatch(addToast({ message: 'Failed to load people', type: 'error' }))
      } finally {
        if (requestId === fetchRequestRef.current) setLoading(false)
      }
    }

    const handleConfirmDelete = async () => {
      const { id } = confirmDelete
      setConfirmDelete({ isOpen: false, id: null, name: '' })
      try {
        await api.delete(`/people/${id}`)
        setPeople(prev => prev.filter(p => p.id !== id))
        dispatch(addToast({ message: 'Person deleted', type: 'success' }))
      } catch {
        dispatch(addToast({ message: 'Failed to delete', type: 'error' }))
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
                <div className="ws-unified-header-left">
                  <span className="ws-unified-header-title">People</span>
                  <span className="ws-unified-header-badge">{total} {total === 1 ? 'person' : 'people'}</span>
                </div>
                <div className="ws-unified-header-actions">
                  <ExpandableSearch
                    placeholder="Search people..."
                    value={search}
                    onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                  />

                  <ViewSettingsButton ref={viewSettingsRef} active={Boolean(sort || showFilterBar || filterPersona !== 'all' || filterStatus !== 'all')}>
                    <div className="ws-vs-title">View settings</div>
                    <div className="ws-vs-row">
                      <span className="ws-vs-label">Sort</span>
                      <button
                        type="button"
                        className="ws-vs-action-btn"
                        onClick={() => {
                          const nextSortMap = { name_asc: 'name_desc', name_desc: '' }
                          setSort(prev => nextSortMap[prev] ?? 'name_asc')
                          setPage(1)
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <ArrowUpDown size={13} /> Order
                        </span>
                        <span style={{ color: '#64748b', fontSize: '0.76rem' }}>
                          {({ name_asc: 'A-Z', name_desc: 'Z-A' })[sort] || 'Default'}
                        </span>
                      </button>
                    </div>
                    <div className="ws-vs-row">
                      <span className="ws-vs-label">Filters</span>
                      <button
                        type="button"
                        className="ws-vs-action-btn"
                        onClick={() => setShowFilterBar(prev => !prev)}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Filter size={13} /> {showFilterBar ? 'Hide filters' : 'Show filters'}
                        </span>
                      </button>
                    </div>
                  </ViewSettingsButton>

                  <ListLayoutToggle />

                  {canCreate && (
                    <button className="attio-btn attio-btn-primary" onClick={() => navigate('/people/add')}>
                      <Plus size={13} style={{ marginRight: '4px' }} /> New Person
                    </button>
                  )}
                </div>
              </div>

              {/* Expandable Filter Box */}
              {showFilterBar && (
                <div className="attio-filter-box" style={{ flexWrap: 'wrap', gap: 10 }}>
                  <FilterRuleBar
                    fields={peopleFilterFields}
                    rules={filterRules}
                    onLastDelete={() => { setShowFilterBar(false); viewSettingsRef.current?.open() }}
                    onChange={(next) => {
                      const pRule = Array.isArray(next) ? next.find(r => r?.field === 'persona' && r.operator === 'is' && String(r.value ?? '').trim()) : null
                      const sRule = Array.isArray(next) ? next.find(r => r?.field === 'status' && r.operator === 'is' && String(r.value ?? '').trim()) : null
                      const nextPersona = pRule ? String(pRule.value).trim() : 'all'
                      const nextStatus = sRule ? String(sRule.value).trim().toLowerCase() : 'all'
                      setFilterRules(next)
                      if (nextPersona !== filterPersona) { setFilterPersona(nextPersona); setPage(1) }
                      if (nextStatus !== filterStatus) { setFilterStatus(nextStatus); setPage(1) }
                    }}
                    searchPlaceholder="Search people fields..."
                    valuePlaceholder="enter value..."
                  />
                </div>
              )}

              {/* Table Card Shell */}
              <div className="attio-table-card">
                <div className="attio-table-wrap">
                  {loading && (
                    <LogoLoader className="ws-logo-loader-section" size={36} label="Loading contacts..." showLabel />
                  )}
                  {!loading && people.length === 0 && (
                    <div style={{ padding: '48px 20px', textAlign: 'center' }}>
                      <p style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--color-gray-700)', marginBottom: 4 }}>No people yet</p>
                      <p style={{ fontSize: '0.8rem', color: 'var(--color-gray-400)', marginBottom: 0 }}>Add your first person to get started</p>
                    </div>
                  )}
                  {!loading && people.length > 0 && isPeopleFiltered && displayedPeople.length === 0 && (
                    <NoFilterMatches entity="people" onClear={() => { setFilterRules([]); setFilterPersona('all'); setFilterStatus('all'); setPage(1) }} />
                  )}
                  {!loading && people.length > 0 && (!isPeopleFiltered || displayedPeople.length > 0) && (
                    <table className="attio-table ws-people-table ws-mobile-cards">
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
                          {orderedPeopleCols.map(col => (
                            <th key={col.key} {...getHeaderDragProps(col)}>{col.label}</th>
                          ))}
                          {(canEdit || canDelete) && (
                            <th style={{ width: 80, textAlign: 'right' }}>Actions</th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {displayedPeople.map(row => {
                          const statusStyle = getPillStyle(row.status)
                          const personaStyle = getPillStyle(row.persona)
                          const isRowSelected = selectedIds.includes(row.id)

                          const renderPeopleCell = (colKey) => {
                            switch (colKey) {
                              case 'name':
                                return (
                                  <td key={colKey}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                      <div className="attio-avatar" style={{ background: getAvatarColor(row.name) }}>
                                        {getSingleLetter(row.name)}
                                      </div>
                                      <button
                                        type="button"
                                        className="ws-table-primary-text"
                                        style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', fontWeight: 600, fontSize: '0.74rem', color: '#1e293b', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                        title={row.name}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          navigate(`/people/${row.id}`)
                                        }}
                                      >
                                        {row.name}
                                      </button>
                                    </div>
                                  </td>
                                )
                              case 'email':
                                return (
                                  <td key={colKey}>
                                    <span style={{ fontSize: '0.82rem', color: 'var(--color-gray-600)' }}>{row.email || '—'}</span>
                                  </td>
                                )
                              case 'phone':
                                return (
                                  <td key={colKey}>
                                    <span style={{ fontSize: '0.82rem', color: 'var(--color-gray-600)' }}>{row.phone || '—'}</span>
                                  </td>
                                )
                              case 'gstin':
                                return (
                                  <td key={colKey}>
                                    <span style={{ fontSize: '0.82rem', color: 'var(--color-gray-600)' }}>{row.gstin || '—'}</span>
                                  </td>
                                )
                              case 'persona':
                                return (
                                  <td key={colKey}>
                                    <span
                                      className="ws-pill-topic"
                                      style={{
                                        background: personaStyle.bg,
                                        color: personaStyle.text,
                                        borderColor: personaStyle.border,
                                        padding: '3px 10px',
                                        height: 24,
                                        fontWeight: 600,
                                        borderRadius: 6
                                      }}
                                    >
                                      {row.persona || 'Lead'}
                                    </span>
                                  </td>
                                )
                              case 'status':
                                return (
                                  <td key={colKey}>
                                    <span
                                      className="ws-pill-topic"
                                      style={{
                                        background: statusStyle.bg,
                                        color: statusStyle.text,
                                        borderColor: statusStyle.border,
                                        padding: '3px 10px',
                                        height: 24,
                                        minWidth: 56,
                                        borderRadius: 6
                                      }}
                                    >
                                      {row.status}
                                    </span>
                                  </td>
                                )
                              case 'created_by':
                                return (
                                  <td key={colKey}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                                      <span style={{ fontWeight: 600, fontSize: '0.80rem', color: '#1e293b' }}>
                                        {row.created_by_name || 'Admin'}
                                      </span>
                                      {(row.created_by_name || 'Admin').toLowerCase().trim() !== (row.created_by_role || 'Admin').toLowerCase().trim() && (
                                        <span style={{
                                          fontSize: '0.70rem',
                                          fontWeight: 500,
                                          color: (row.created_by_role || 'Admin').toLowerCase() === 'member' ? '#2563eb' : '#64748b'
                                        }}>
                                          ({(row.created_by_role || '').toLowerCase() === 'member' ? 'Member' : 'Admin'})
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                )
                              default:
                                return null
                            }
                          }

                          return (
                            <tr
                              key={row.id}
                              onClick={() => navigate(`/people/${row.id}`)}
                              style={{ background: isRowSelected ? '#f0f5ff' : undefined, cursor: 'pointer' }}
                            >
                              <td
                                style={{ textAlign: 'left', paddingLeft: 4 }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  className="attio-chk"
                                  checked={isRowSelected}
                                  onChange={() => handleSelectRow(row.id)}
                                />
                              </td>
                              {orderedPeopleCols.map(col => renderPeopleCell(col.key))}
                              {(canEdit || canDelete) && (
                                <td onClick={(e) => e.stopPropagation()}>
                                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                                    {canEdit && (
                                      <EditIconButton
                                        onClick={() => navigate('/people/edit', { state: { personId: row.id } })}
                                        title="Edit Person"
                                      />
                                    )}
                                    {canDelete && (
                                      <button
                                        className="ws-chat-history-delete-btn"
                                        style={{ padding: 6 }}
                                        onClick={() => setConfirmDelete({ isOpen: true, id: row.id, name: row.name })}
                                        title="Delete"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Pagination component */}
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

        <ConfirmModal
          isOpen={confirmDelete.isOpen}
          title="Delete Person"
          message={`Are you sure you want to delete "${confirmDelete.name}"?`}
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirmDelete({ isOpen: false, id: null, name: '' })}
        />
      </div>
    )
  }
