import React, { useCallback } from 'react'
import {
  Boxes,
  CreditCard,
  Package,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react'
import TabularReportShell from './TabularReportShell'
import { formatCompactINR, formatReportINR } from './reportFormatters'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'

const PURCHASE_VIEWS = [
  { key: 'items', title: 'Purchased Items', sub: 'Summary by item', icon: Package },
  { key: 'entries', title: 'Purchase Entries', sub: 'Supplier purchase history', icon: ShoppingBag }
]

function getCatalogStockBadgeStyle(stockBase) {
  if (stockBase <= 0) return { bg: '#fee2e2', color: '#dc2626', border: '#fecaca' }
  if (stockBase <= 10) return { bg: '#fef3c7', color: '#d97706', border: '#fde68a' }
  return { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' }
}

function formatItemCodeSubtext(r, fallback) {
  if (r.sku && r.sku !== '—') return `SKU: ${r.sku}`
  if (r.hsnCode && r.hsnCode !== '—') return `HSN: ${r.hsnCode}`
  return fallback
}

const ITEM_SUMMARY_COLUMNS = [
  {
    key: 'productName',
    label: 'Item Purchased',
    csvValue: r => r.productName,
    render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="attio-avatar" style={{ background: getAvatarColor(r.productName) }}>
          {getSingleLetter(r.productName)}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span className="ws-table-primary-text" title={r.productName} style={{ fontWeight: 600, fontSize: '0.74rem', color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {r.productName}
          </span>
          <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
            {formatItemCodeSubtext(r, 'Import stock item')}
          </span>
        </div>
      </div>
    )
  },
  {
    key: 'category',
    label: 'Category',
    render: r => {
      const catStyle = getCategoryTagStyle(r.category)
      return (
        <span className="attio-category-tag" style={{ background: catStyle.bg, color: catStyle.text, border: `1px solid ${catStyle.border}`, borderRadius: 6, padding: '3px 10px', fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
          {r.category || 'Unassigned'}
        </span>
      )
    }
  },
  {
    key: 'suppliersLabel',
    label: 'Suppliers',
    csvValue: r => r.suppliersLabel,
    render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="attio-avatar" style={{ background: getAvatarColor(r.suppliersLabel) }}>
          {getSingleLetter(r.suppliersLabel)}
        </div>
        <span style={{ fontWeight: 500, fontSize: '0.74rem', color: '#1e293b' }} title={r.suppliersLabel}>
          {r.suppliersLabel}
        </span>
      </div>
    )
  },
  {
    key: 'qtyDisplay',
    label: 'Qty Purchased',
    render: r => (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
        <span style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
          {r.qtyDisplay}
        </span>
        {r.qtyDetail && <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>{r.qtyDetail}</span>}
      </div>
    )
  },
  {
    key: 'avgBuyingPrice',
    label: 'Avg Buy Price',
    cellClassName: 'ws-td-price',
    csvValue: r => r.avgBuyingPrice,
    render: r => (
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatReportINR(r.avgBuyingPrice)}</span>
        {r.rateSubtext && <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>{r.rateSubtext}</span>}
      </div>
    )
  },
  {
    key: 'totalSpend',
    label: 'Total Amount',
    cellClassName: 'ws-td-price',
    csvValue: r => r.totalSpend,
    render: r => <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatReportINR(r.totalSpend)}</span>
  },
  {
    key: 'totalPaid',
    label: 'Paid',
    cellClassName: 'ws-td-price',
    csvValue: r => r.totalPaid,
    render: r => <span style={{ color: '#15803d', fontWeight: 600 }}>{formatReportINR(r.totalPaid)}</span>
  },
  {
    key: 'balanceDue',
    label: 'Balance',
    cellClassName: 'ws-td-price',
    csvValue: r => r.balanceDue,
    render: r => (
      <span style={{ color: r.balanceDue > 0 ? '#dc2626' : '#475569', fontWeight: 600 }}>
        {formatReportINR(r.balanceDue)}
      </span>
    )
  },
  {
    key: 'currentCatalogStockLabel',
    label: 'Current Stock',
    csvValue: r => (r.currentCatalogStockDetail ? `${r.currentCatalogStockLabel} (${r.currentCatalogStockDetail})` : r.currentCatalogStockLabel),
    render: r => {
      if (r.currentCatalogStockLabel === 'Not synced' || r.currentCatalogStockLabel === '—') {
        return <span style={{ color: '#64748b', fontSize: '0.78rem' }}>{r.currentCatalogStockLabel}</span>
      }
      const badge = getCatalogStockBadgeStyle(r.currentCatalogStockBaseLeft ?? 0)
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
          <span style={{ background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`, borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
            {r.currentCatalogStockLabel}
          </span>
          {r.currentCatalogStockDetail && (
            <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
              {r.currentCatalogStockDetail}
            </span>
          )}
        </div>
      )
    }
  },
  {
    key: 'lastPurchasedAt',
    label: 'Last Purchased',
    render: r => <span style={{ color: '#64748b' }}>{r.lastPurchasedAt}</span>
  }
]

const PURCHASE_ENTRY_COLUMNS = [
  {
    key: 'productName',
    label: 'Item Purchased',
    csvValue: r => r.productName,
    render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="attio-avatar" style={{ background: getAvatarColor(r.productName) }}>
          {getSingleLetter(r.productName)}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span className="ws-rep-ref-cell" title={r.productName} style={{ fontSize: '0.74rem', fontWeight: 600, color: '#1e293b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {r.productName}
          </span>
          <span className="ws-rep-subtext">
            {formatItemCodeSubtext(r, 'Import lot')}
          </span>
        </div>
      </div>
    )
  },
  {
    key: 'supplierName',
    label: 'Supplier',
    csvValue: r => r.supplierName,
    render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="attio-avatar" style={{ background: getAvatarColor(r.supplierName) }}>
          {getSingleLetter(r.supplierName)}
        </div>
        <div>
          <div style={{ fontWeight: 500, fontSize: '0.74rem', color: '#1e293b' }} title={r.supplierName}>
            {r.supplierName}
          </div>
          {r.supplierLocation && r.supplierLocation !== '—' && (
            <div className="ws-rep-subtext">{r.supplierLocation}</div>
          )}
        </div>
      </div>
    )
  },
  {
    key: 'category',
    label: 'Category',
    render: r => {
      const catStyle = getCategoryTagStyle(r.category)
      return (
        <span className="attio-category-tag" style={{ background: catStyle.bg, color: catStyle.text, border: `1px solid ${catStyle.border}`, borderRadius: 6, padding: '3px 10px', fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
          {r.category || 'Unassigned'}
        </span>
      )
    }
  },
  {
    key: 'qtyDisplay',
    label: 'Qty Purchased',
    render: r => (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
        <span style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
          {r.qtyDisplay}
        </span>
        {r.qtyDetail && <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>{r.qtyDetail}</span>}
      </div>
    )
  },
  {
    key: 'buyingPrice',
    label: 'Buy Rate',
    cellClassName: 'ws-td-price',
    csvValue: r => r.buyingPrice,
    render: r => (
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatReportINR(r.buyingPrice)}</span>
        {r.rateSubtext && <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>{r.rateSubtext}</span>}
      </div>
    )
  },
  {
    key: 'totalCost',
    label: 'Total Cost',
    cellClassName: 'ws-td-price',
    csvValue: r => r.totalCost,
    render: r => <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatReportINR(r.totalCost)}</span>
  },
  {
    key: 'paidAmount',
    label: 'Paid',
    cellClassName: 'ws-td-price',
    csvValue: r => r.paidAmount,
    render: r => <span style={{ color: '#15803d', fontWeight: 600 }}>{formatReportINR(r.paidAmount)}</span>
  },
  {
    key: 'balanceDue',
    label: 'Balance Due',
    cellClassName: 'ws-td-price',
    csvValue: r => r.balanceDue,
    render: r => (
      <span style={{ color: r.balanceDue > 0 ? '#dc2626' : '#475569', fontWeight: 600 }}>
        {formatReportINR(r.balanceDue)}
      </span>
    )
  },
  {
    key: 'paymentMode',
    label: 'Mode',
    render: r => <span style={{ color: '#475569' }}>{r.paymentMode}</span>
  },
  {
    key: 'status',
    label: 'Status',
    render: r => (
      <span style={{ background: '#e0e7ff', color: '#3730a3', border: '1px solid #c7d2fe', borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 500, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 52 }}>
        {r.status}
      </span>
    )
  },
  {
    key: 'createdAt',
    label: 'Date',
    render: r => <span style={{ color: '#64748b' }}>{r.createdAt}</span>
  }
]

function buildPurchaseCards(data) {
  const s = data?.summary || {}
  const top = s.topItem
  const avgLotSpend = s.totalLots > 0 ? Math.round((s.totalPurchaseValue || 0) / s.totalLots) : 0
  const paidPct = s.totalPurchaseValue > 0 ? Math.round(((s.totalPaid || 0) / s.totalPurchaseValue) * 100) : 0

  return [
    {
      key: 'spend',
      type: 'split',
      title: 'Procurement & payables',
      icon: CreditCard,
      badgeTone: 'blue',
      leftLabel: 'Paid to suppliers',
      leftValue: formatCompactINR(s.totalPaid),
      leftSub: `${paidPct}% settled`,
      rightLabel: 'Balance due',
      rightValue: formatCompactINR(s.totalBalanceDue),
      rightSub: (s.totalBalanceDue || 0) > 0 ? 'Payable balance' : 'Fully paid',
      footerText: `Total spend: ${formatReportINR(s.totalPurchaseValue || 0)}`
    },
    {
      key: 'items',
      type: 'metrics',
      title: 'Items & suppliers',
      icon: Boxes,
      badgeTone: 'violet',
      value: `${s.uniqueItemsPurchased || 0} items`,
      sub: `${(s.totalQtyPurchased || 0).toLocaleString('en-IN')} units imported from ${s.uniqueSuppliers || 0} suppliers`,
      metrics: [
        { label: 'Unique items', value: s.uniqueItemsPurchased || 0 },
        { label: 'Suppliers', value: s.uniqueSuppliers || 0, tone: 'blue' },
        { label: 'Synced', value: s.addedCount || 0, tone: 'green' },
        { label: 'Pending', value: s.pendingCount || 0, tone: (s.pendingCount || 0) > 0 ? 'amber' : '' }
      ]
    },
    {
      key: 'lots',
      type: 'metrics',
      title: 'Spend overview',
      icon: ShoppingBag,
      badgeTone: 'green',
      value: formatCompactINR(s.totalPurchaseValue || 0),
      sub: 'Total procurement value in period',
      metrics: [
        { label: 'Avg entry', value: formatCompactINR(avgLotSpend) },
        { label: 'Total qty', value: (s.totalQtyPurchased || 0).toLocaleString('en-IN'), tone: 'blue' },
        { label: 'Paid %', value: `${paidPct}%`, tone: paidPct >= 80 ? 'green' : 'amber' },
        { label: 'Suppliers', value: s.uniqueSuppliers || 0 }
      ]
    },
    {
      key: 'top-item',
      type: 'metrics',
      title: 'Top purchased item',
      icon: TrendingUp,
      badgeTone: 'amber',
      value: top ? formatCompactINR(top.spend) : '—',
      sub: top ? top.name : 'No items recorded in period',
      metrics: [
        { label: 'Qty bought', value: top?.qtyDisplay || '—', tone: 'blue' },
        { label: 'Suppliers', value: s.uniqueSuppliers || 0 },
        { label: 'Unique items', value: s.uniqueItemsPurchased || 0 },
        { label: 'Total spend', value: top ? formatReportINR(top.spend) : '—', tone: 'green' }
      ]
    }
  ]
}

export default function PurchaseReport() {
  const getViewConfig = useCallback((viewKey, data) => {
    const items = data?.itemSummary || []
    const entries = data?.purchaseRows || []

    if (viewKey === 'entries') {
      const addedCount = entries.filter(r => r.status === 'Added').length
      return {
        title: 'Purchase Entries Ledger',
        subtitle: `${entries.length} stock purchase entr${entries.length === 1 ? 'y' : 'ies'} recorded in period`,
        searchPlaceholder: 'Search item, supplier, SKU...',
        columns: PURCHASE_ENTRY_COLUMNS,
        rows: entries,
        statusTabs: [
          { key: 'All', label: 'All Entries', count: entries.length },
          { key: 'Added', label: 'Added to Stock', count: addedCount }
        ],
        accountAllLabel: 'All suppliers',
        accountOptions: data?.filters?.suppliers || [],
        matchesStatus: (row, tab) => row.status === tab,
        matchesAccount: (row, acc) => row.supplierName === acc,
        matchesSearch: (row, q) =>
          String(row.productName || '').toLowerCase().includes(q)
          || String(row.supplierName || '').toLowerCase().includes(q)
          || String(row.sku || '').toLowerCase().includes(q)
          || String(row.hsnCode || '').toLowerCase().includes(q)
          || String(row.category || '').toLowerCase().includes(q)
      }
    }

    const withBalanceCount = items.filter(i => (i.balanceDue || 0) > 0).length
    const settledCount = items.length - withBalanceCount

    return {
      title: 'Purchased Items Summary',
      subtitle: `${items.length} unique item${items.length === 1 ? '' : 's'} purchased · sorted by spend`,
      searchPlaceholder: 'Search item, supplier, SKU...',
      columns: ITEM_SUMMARY_COLUMNS,
      rows: items,
      statusTabs: [
        { key: 'All', label: 'All Items', count: items.length },
        { key: 'Settled', label: 'Fully Paid', count: settledCount },
        { key: 'Due', label: 'Has Balance Due', count: withBalanceCount }
      ],
      accountOptions: [],
      matchesStatus: (row, tab) => {
        if (tab === 'Due') return (row.balanceDue || 0) > 0
        if (tab === 'Settled') return (row.balanceDue || 0) <= 0
        return true
      },
      matchesSearch: (row, q) =>
        String(row.productName || '').toLowerCase().includes(q)
        || String(row.suppliersLabel || '').toLowerCase().includes(q)
        || String(row.sku || '').toLowerCase().includes(q)
        || String(row.hsnCode || '').toLowerCase().includes(q)
        || String(row.category || '').toLowerCase().includes(q)
    }
  }, [])

  return (
    <TabularReportShell
      navLabel="Purchase Report"
      title="Purchase Report"
      subtitle="Purchased items summary, supplier quantities, and procurement spend data"
      endpoint="/reports/purchase-report"
      csvPrefix="workshop-purchase-report"
      quickRoute="/import-stock"
      quickRouteLabel="Open import stock"
      views={PURCHASE_VIEWS}
      buildCards={buildPurchaseCards}
      getViewConfig={getViewConfig}
    />
  )
}
