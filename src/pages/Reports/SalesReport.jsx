import React, { useCallback } from 'react'
import { Package, Receipt, IndianRupee, ShoppingCart, FileCheck2, Crown } from 'lucide-react'
import TabularReportShell from './TabularReportShell'
import { formatCompactINR, formatReportINR } from './reportFormatters'
import { getAvatarColor, getSingleLetter, getCategoryTagStyle } from '../../utils/tableHelpers'

const SALES_VIEWS = [
  { key: 'products', title: 'Product Sales', sub: 'Qty & revenue per product', icon: Package },
  { key: 'invoices', title: 'Sales Invoices', sub: 'Bill-by-bill ledger', icon: Receipt }
]

function getStockPillStyle(stockBase, stock) {
  const num = stockBase ?? stock ?? 0
  if (num <= 0) return { bg: '#fee2e2', color: '#dc2626', border: '#fecaca' }
  if (num <= 10) return { bg: '#fef3c7', color: '#d97706', border: '#fde68a' }
  return { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' }
}

function formatSalesItemSubtext(r) {
  if (r.sku && r.sku !== '—') return `SKU: ${r.sku}`
  if (r.hsnCode && r.hsnCode !== '—') return `HSN: ${r.hsnCode}`
  return 'Catalog item'
}

const PRODUCT_COLUMNS = [
  {
    key: 'productName',
    label: 'Product',
    csvValue: r => r.productName,
    render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="attio-avatar" style={{ background: getAvatarColor(r.productName) }}>
          {getSingleLetter(r.productName)}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span className="ws-table-primary-text" style={{ fontWeight: 535, fontSize: '0.89rem', color: '#1e293b' }}>
            {r.productName}
          </span>
          <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
            {formatSalesItemSubtext(r)}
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
    key: 'ordersCount',
    label: 'Orders',
    render: r => <span style={{ fontWeight: 500, color: '#334155' }}>{r.ordersCount}</span>
  },
  {
    key: 'billQtyDisplay',
    label: 'Via Bill',
    csvValue: r => r.billQtyDisplay,
    render: r => (
      <span style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' }}>
        {r.billQtyDisplay || '0'}
      </span>
    )
  },
  {
    key: 'quoteQtyDisplay',
    label: 'Via Quote',
    csvValue: r => r.quoteQtyDisplay,
    render: r => (
      <span style={{ background: '#f5f3ff', color: '#6d28d9', border: '1px solid #ddd6fe', borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' }}>
        {r.quoteQtyDisplay || '0'}
      </span>
    )
  },
  {
    key: 'qtyDisplay',
    label: 'Qty Sold',
    csvValue: r => r.qtyDisplay,
    render: r => (
      <span style={{ background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' }}>
        {r.qtyDisplay}
      </span>
    )
  },
  {
    key: 'avgSellPrice',
    label: 'Avg Rate',
    cellClassName: 'ws-td-price',
    csvValue: r => r.avgSellPrice,
    render: r => <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatReportINR(r.avgSellPrice)}</span>
  },
  {
    key: 'grossSales',
    label: 'Gross Sales',
    cellClassName: 'ws-td-price',
    csvValue: r => r.grossSales,
    render: r => <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatReportINR(r.grossSales)}</span>
  },
  {
    key: 'netRevenue',
    label: 'Net Revenue',
    cellClassName: 'ws-td-price',
    csvValue: r => r.netRevenue,
    render: r => <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatReportINR(r.netRevenue)}</span>
  },
  {
    key: 'purchasedQtyDisplay',
    label: 'Purchased Qty',
    csvValue: r => r.purchasedQtyDisplay,
    render: r => (
      <span style={{ background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
        {r.purchasedQtyDisplay || '0'}
      </span>
    )
  },
  {
    key: 'currentStockLabel',
    label: 'Current Qty',
    csvValue: r => (r.currentStockDetail ? `${r.currentStockLabel} (${r.currentStockDetail})` : r.currentStockLabel),
    render: r => {
      if (r.currentStockLabel === '—') {
        return <span style={{ color: '#9ca3af' }}>—</span>
      }
      const badge = getStockPillStyle(r.currentStockBaseLeft, r.currentStock)
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
          <span style={{ background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`, borderRadius: 6, padding: '2px 10px', height: 22, fontSize: '0.75rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
            {r.currentStockLabel}
          </span>
          {r.currentStockDetail && (
            <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>
              {r.currentStockDetail}
            </span>
          )}
        </div>
      )
    }
  },
  {
    key: 'lastSoldAt',
    label: 'Last Sold',
    render: r => <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{r.lastSoldAt}</span>
  }
]

const INVOICE_COLUMNS = [
  {
    key: 'billNumber',
    label: 'Bill #',
    csvValue: r => r.billNumber,
    render: r => (
      <div>
        <div className="ws-rep-ref-cell">{r.billNumber}</div>
        {r.orderNumber && r.orderNumber !== '—' && (
          <div className="ws-rep-subtext">Order: {r.orderNumber}</div>
        )}
      </div>
    )
  },
  {
    key: 'customerName',
    label: 'Customer',
    csvValue: r => r.customerName,
    render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="attio-avatar" style={{ background: getAvatarColor(r.customerName) }}>
          {getSingleLetter(r.customerName)}
        </div>
        <span style={{ fontWeight: 535, fontSize: '0.89rem', color: '#1e293b' }} title={r.customerName}>
          {r.customerName}
        </span>
      </div>
    )
  },
  {
    key: 'itemsSummary',
    label: 'Items Sold',
    cellClassName: 'ws-rep-items-cell',
    csvValue: r => r.itemsSummary,
    render: r => <span>{r.itemsSummary}</span>
  },
  {
    key: 'totalQty',
    label: 'Total Qty',
    render: r => <span>{r.totalQty}</span>
  },
  {
    key: 'discount',
    label: 'Discount',
    cellClassName: 'ws-td-price',
    csvValue: r => r.discount,
    render: r => <span style={{ fontWeight: 500, color: '#64748b' }}>{formatReportINR(r.discount)}</span>
  },
  {
    key: 'amount',
    label: 'Total Billed',
    cellClassName: 'ws-td-price',
    csvValue: r => r.amount,
    render: r => <span style={{ fontWeight: 600, color: '#1e293b' }}>{formatReportINR(r.amount)}</span>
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
    label: 'Bill Date',
    render: r => <span style={{ color: '#64748b' }}>{r.createdAt}</span>
  }
]

function buildSalesCards(data) {
  const s = data?.summary || {}
  const top = s.topProduct
  const avgOrder = s.totalBills > 0 ? Math.round((s.totalRevenue || 0) / s.totalBills) : 0
  const collectionPct = s.totalRevenue > 0 ? Math.round(((s.paidRevenue || 0) / s.totalRevenue) * 100) : 0

  return [
    {
      key: 'revenue',
      type: 'split',
      title: 'Sales & collection',
      icon: IndianRupee,
      badgeTone: 'blue',
      leftLabel: 'Collected',
      leftValue: formatCompactINR(s.paidRevenue),
      leftSub: `${s.paidBills || 0} paid bills`,
      rightLabel: 'Unpaid due',
      rightValue: formatCompactINR(s.unpaidRevenue),
      rightSub: `${s.unpaidBills || 0} unpaid bills`,
      footerText: `Total billed: ${formatReportINR(s.totalRevenue || 0)} (${collectionPct}% collected)`
    },
    {
      key: 'products',
      type: 'metrics',
      title: 'Products & volume sold',
      icon: ShoppingCart,
      badgeTone: 'violet',
      value: `${s.totalProductsSold || 0} products`,
      sub: `${(s.totalQtySold || 0).toLocaleString('en-IN')} total units sold across ${s.totalBills || 0} bills`,
      metrics: [
        { label: 'Bills', value: s.totalBills || 0 },
        { label: 'Units sold', value: (s.totalQtySold || 0).toLocaleString('en-IN'), tone: 'blue' },
        { label: 'Discounts', value: formatCompactINR(s.totalDiscount || 0) },
        { label: 'Avg bill', value: formatCompactINR(avgOrder), tone: 'green' }
      ]
    },
    {
      key: 'invoices',
      type: 'metrics',
      title: 'Invoice health',
      icon: FileCheck2,
      badgeTone: 'green',
      value: formatCompactINR(s.totalRevenue || 0),
      sub: 'Total sales value in selected period',
      metrics: [
        { label: 'Paid', value: s.paidBills || 0, tone: 'green' },
        { label: 'Unpaid', value: s.unpaidBills || 0, tone: (s.unpaidBills || 0) > 0 ? 'red' : '' },
        { label: 'Collected %', value: `${collectionPct}%`, tone: collectionPct >= 80 ? 'green' : 'amber' },
        { label: 'Customers', value: data?.filters?.customers?.length || 0 }
      ]
    },
    {
      key: 'top-product',
      type: 'metrics',
      title: 'Top selling product',
      icon: Crown,
      badgeTone: 'amber',
      value: top ? formatCompactINR(top.revenue) : '—',
      sub: top ? top.name : 'No product sales in period',
      metrics: [
        { label: 'Qty sold', value: top?.qtyDisplay || '—', tone: 'blue' },
        { label: 'Orders', value: top?.ordersCount || 0 },
        { label: 'Catalog SKUs', value: s.totalProductsSold || 0 },
        { label: 'Top revenue', value: top ? formatReportINR(top.revenue) : '—', tone: 'green' }
      ]
    }
  ]
}

export default function SalesReport() {
  const getViewConfig = useCallback((viewKey, data) => {
    const products = data?.productSales || []
    const invoices = data?.invoiceRows || []

    if (viewKey === 'invoices') {
      const paidCount = invoices.filter(r => r.status === 'Paid').length
      const unpaidCount = invoices.length - paidCount
      return {
        title: 'Sales Invoices Ledger',
        subtitle: `${invoices.length} invoices issued in period`,
        searchPlaceholder: 'Search bill #, customer, item...',
        columns: INVOICE_COLUMNS,
        rows: invoices,
        statusTabs: [
          { key: 'All', label: 'All', count: invoices.length },
          { key: 'Paid', label: 'Paid', count: paidCount },
          { key: 'Unpaid', label: 'Unpaid', count: unpaidCount }
        ],
        accountAllLabel: 'All customers',
        accountOptions: data?.filters?.customers || [],
        matchesStatus: (row, tab) => row.status === tab,
        matchesAccount: (row, acc) => row.customerName === acc,
        matchesSearch: (row, q) =>
          String(row.billNumber || '').toLowerCase().includes(q)
          || String(row.orderNumber || '').toLowerCase().includes(q)
          || String(row.customerName || '').toLowerCase().includes(q)
          || String(row.itemsSummary || '').toLowerCase().includes(q)
      }
    }

    const withDueCount = products.filter(p => (p.unpaidRevenue || 0) > 0).length
    const fullyPaidCount = products.length - withDueCount

    return {
      title: 'Product-Wise Sales Breakdown',
      subtitle: `${products.length} product${products.length === 1 ? '' : 's'} sold in period · sorted by revenue`,
      searchPlaceholder: 'Search product, SKU, HSN...',
      columns: PRODUCT_COLUMNS,
      rows: products,
      statusTabs: [
        { key: 'All', label: 'All Products', count: products.length },
        { key: 'Collected', label: 'Fully Collected', count: fullyPaidCount },
        { key: 'HasDue', label: 'Has Unpaid Due', count: withDueCount }
      ],
      accountOptions: [],
      matchesStatus: (row, tab) => {
        if (tab === 'HasDue') return (row.unpaidRevenue || 0) > 0
        if (tab === 'Collected') return (row.unpaidRevenue || 0) <= 0
        return true
      },
      matchesSearch: (row, q) =>
        String(row.productName || '').toLowerCase().includes(q)
        || String(row.sku || '').toLowerCase().includes(q)
        || String(row.hsnCode || '').toLowerCase().includes(q)
        || String(row.category || '').toLowerCase().includes(q)
    }
  }, [])

  return (
    <TabularReportShell
      navLabel="Sales Report"
      title="Sales Report"
      subtitle="Product-wise quantities sold, revenue totals, and invoice sales data"
      endpoint="/reports/sales-report"
      csvPrefix="workshop-sales-report"
      quickRoute="/billing"
      quickRouteLabel="Open billing"
      views={SALES_VIEWS}
      buildCards={buildSalesCards}
      getViewConfig={getViewConfig}
    />
  )
}
