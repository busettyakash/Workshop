import React, { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router'
import Topbar from '../../components/layout/Topbar'
import Sidebar from '../../components/layout/Sidebar'
import { ReportsIcon } from '../../components/icons/SidebarIcons'
import { useAppDispatch, useAppSelector } from '../../redux/hooks'
import { setActiveNav, selectSidebarOpen } from '../../redux/slices/uiSlice'
import api from '../../api/client'
import ReportsDashboardView from './ReportsDashboardView'
import './Reports.css'

export default function ReportsPage() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  const [activeTab, setActiveTab] = useState('billing')
  const [dayFilter, setDayFilter] = useState('Last 6 months')
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() - 30)
    return d.toISOString().slice(0, 10)
  })
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10))
  const [showFilterMenu, setShowFilterMenu] = useState(false)

  const [overview, setOverview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const requestSequence = React.useRef(0)

  useEffect(() => {
    dispatch(setActiveNav('Reports'))
  }, [dispatch])

  const loadOverview = useCallback(async (forceFresh = false) => {
    const requestId = ++requestSequence.current
    const requestTab = activeTab
    const requestDayFilter = dayFilter
    const requestStart = customStart
    const requestEnd = customEnd
    setLoading(true)
    setError('')
    try {
      const params = { tab: activeTab, dayFilter }
      if (dayFilter === 'Custom date') {
        params.startDate = customStart
        params.endDate = customEnd
      }
      if (forceFresh) params._t = Date.now()
      const res = await api.get('/reports/overview', { params })
      if (requestId === requestSequence.current && requestTab === activeTab && requestDayFilter === dayFilter && requestStart === customStart && requestEnd === customEnd) {
        setOverview(res.data)
      }
    } catch (err) {
      if (requestId === requestSequence.current) {
        setError(err.response?.data?.error || err.message || 'Failed to load reports')
      }
    } finally {
      if (requestId === requestSequence.current) setLoading(false)
    }
  }, [activeTab, dayFilter, customStart, customEnd])

  useEffect(() => {
    void loadOverview(refreshTick > 0)
  }, [loadOverview, refreshTick])

  return (
    <div className="ws-dash-layout">
      <Sidebar />
      <div className={`ws-dash-content ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
        <Topbar
          breadcrumbs={[
            { label: 'Reports', icon: <ReportsIcon size={15} />, to: '/reports' },
            { label: 'Overview' },
          ]}
        />

          <main className="ws-reports-main">
            <ReportsDashboardView
              activeTab={activeTab}
              onTabChange={setActiveTab}
              dayFilter={dayFilter}
              onDayFilterChange={setDayFilter}
              customStart={customStart}
              customEnd={customEnd}
              onCustomStartChange={setCustomStart}
              onCustomEndChange={setCustomEnd}
              overview={overview}
              loading={loading}
              error={error}
              onRefresh={() => setRefreshTick(t => t + 1)}
              onNavigateRoute={navigate}
              showFilterMenu={showFilterMenu}
              setShowFilterMenu={setShowFilterMenu}
            />
          </main>
      </div>
    </div>
  )
}
