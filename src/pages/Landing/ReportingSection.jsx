import React, { useState } from 'react'
import { useNavigate } from 'react-router'
import ReportsDashboardView from '../Reports/ReportsDashboardView'
import './Landing.css'

const SHOWCASE_DATA = {
  billing: {
    tab: 'billing',
    dayFilter: 'Last 6 months',
    periodLabels: { start: 'Jul 2026', end: 'Dec 2026' },
    summary: {
      card1: {
        title: 'Billed value',
        leftLabel: 'Gross (with GST)',
        leftValue: 490211,
        leftSub: '37 total bills',
        rightLabel: 'Net (without GST)',
        rightValue: 415433,
        rightSub: 'Before tax & charges',
        footerText: '18 active customer accounts'
      },
      card2: {
        title: 'Collected revenue',
        value: 412850,
        sub: '31 paid bills · 18 accounts',
        metrics: [
          { label: 'Paid', value: 412850, format: 'currency', tone: 'neutral' },
          { label: 'Unpaid', value: 77361, format: 'currency', tone: 'red' },
          { label: 'Discounts', value: 12450, format: 'currency', tone: 'neutral' },
          { label: 'GST Tax', value: 74778, format: 'currency', tone: 'neutral' }
        ]
      },
      card3: {
        title: 'Billing health',
        value: 37,
        sub: 'Invoices by payment status',
        metrics: [
          { label: 'Paid', value: 31, format: 'number', tone: 'green' },
          { label: 'Unpaid', value: 6, format: 'number', tone: 'red' },
          { label: 'Avg bill', value: 13249, format: 'currency', tone: 'neutral' },
          { label: 'Open quotes', value: 8, format: 'number', tone: 'neutral' }
        ]
      },
      card4: {
        title: 'Collection rate',
        pct: 84.2,
        sub: 'Paid share of total billed amount',
        tone: 'green',
        leftLabel: 'Avg / period',
        leftValue: 81702,
        rightLabel: 'Healthy range',
        rightValue: '80–100%'
      }
    },
    monthlyChart: {
      title: 'Billed vs collected by period',
      subtitle: 'Paid next to unpaid · collection % on top',
      legend: [
        { key: 'barA', label: 'Paid', color: '#8baac9' },
        { key: 'barB', label: 'Unpaid', color: '#fc5c5c' }
      ],
      data: [
        { label: 'Jul 2026', barA: 64000, barB: 12000, barC: 0, pct: 84 },
        { label: 'Aug 2026', barA: 98500, barB: 24500, barC: 0, pct: 80 },
        { label: 'Sep 2026', barA: 146350, barB: 40861, barC: 0, pct: 78 },
        { label: 'Oct 2026', barA: 52000, barB: 8000, barC: 0, pct: 87 },
        { label: 'Nov 2026', barA: 34000, barB: 4000, barC: 0, pct: 89 },
        { label: 'Dec 2026', barA: 18000, barB: 0, barC: 0, pct: 100 }
      ]
    },
    spreadChart: {
      title: 'Collection spread',
      subtitle: 'Accounts per collection tier',
      legend: [
        { label: 'Under-collected (<80%)', color: '#f5b82e' },
        { label: 'Healthy (80–100%)', color: '#89dd8d' },
        { label: 'Has unpaid', color: '#fb5656' }
      ],
      data: [
        { label: '< 50%', count: 1, tone: 'amber' },
        { label: '50–80%', count: 3, tone: 'amber' },
        { label: '80–99%', count: 4, tone: 'green' },
        { label: '100% Paid', count: 8, tone: 'green' },
        { label: 'Has Unpaid', count: 2, tone: 'red' }
      ]
    },
    table: {
      title: 'Bills needing action',
      subtitle: 'Unpaid first, then paid · 4 sample invoices',
      tabs: [
        { key: 'All', label: 'All', count: 4 },
        { key: 'Unpaid', label: 'Unpaid', count: 2 },
        { key: 'Paid', label: 'Paid', count: 2 }
      ],
      columns: ['Bill', 'Category', 'Customer', 'Billed', 'Unpaid', 'Status', 'Discount', 'Date / Due'],
      rows: [
        { id: 1, ref: 'INV-2041', secondary: 'Grains & Staples', account: 'Sri Lakshmi Traders', primaryValue: 42800, secondaryValue: 42800, status: 'Unpaid', extraMetric: 800, dateLabel: '2026-09-18' },
        { id: 2, ref: 'INV-2045', secondary: 'Oils & Pulses', account: 'Metro Mart Retail', primaryValue: 34561, secondaryValue: 34561, status: 'Unpaid', extraMetric: 500, dateLabel: '2026-09-27' },
        { id: 3, ref: 'INV-2039', secondary: 'Beverages', account: 'GreenValley Superstore', primaryValue: 61200, secondaryValue: 0, status: 'Paid', extraMetric: 1200, dateLabel: '2026-09-24' },
        { id: 4, ref: 'INV-2034', secondary: 'Grains & Staples', account: 'Apex Foods Pvt Ltd', primaryValue: 28900, secondaryValue: 0, status: 'Paid', extraMetric: 0, dateLabel: '2026-09-21' }
      ]
    }
  },
  inventory: {
    tab: 'inventory',
    dayFilter: 'Last 6 months',
    periodLabels: { start: 'Jul 2026', end: 'Dec 2026' },
    summary: {
      card1: {
        title: 'Inventory valuation',
        leftLabel: 'Total stock value',
        leftValue: 384500,
        leftSub: '12 catalog SKUs',
        rightLabel: 'Avg SKU value',
        rightValue: 32042,
        rightSub: 'Per product average',
        footerText: '4 product categories tracked'
      },
      card2: {
        title: 'Stock units',
        value: 642,
        sub: '11 in-stock SKUs · 4 categories',
        metrics: [
          { label: 'In stock', value: 11, format: 'number', tone: 'green' },
          { label: 'Low stock', value: 3, format: 'number', tone: 'amber' },
          { label: 'Out of stock', value: 1, format: 'number', tone: 'red' },
          { label: 'Categories', value: 4, format: 'number', tone: 'neutral' }
        ]
      },
      card3: {
        title: 'Catalog health',
        value: 12,
        sub: 'Products by stock threshold',
        metrics: [
          { label: 'Healthy (16+)', value: 8, format: 'number', tone: 'green' },
          { label: 'Low (1–15)', value: 3, format: 'number', tone: 'amber' },
          { label: 'Out (0)', value: 1, format: 'number', tone: 'red' },
          { label: 'Avg units', value: 54, format: 'number', tone: 'neutral' }
        ]
      },
      card4: {
        title: 'Availability rate',
        pct: 91.7,
        sub: 'In-stock share of active catalog',
        tone: 'green',
        leftLabel: 'Avg value / cat',
        leftValue: 96125,
        rightLabel: 'Healthy range',
        rightValue: '85–100%'
      }
    },
    monthlyChart: {
      title: 'Stock value by category',
      subtitle: 'Healthy stock value next to low & critical stock · healthy % on top',
      legend: [
        { key: 'barA', label: 'Healthy value', color: '#8baac9' },
        { key: 'barB', label: 'Low stock value', color: '#9de3a0' },
        { key: 'barC', label: 'Critical (<5) value', color: '#fc5c5c' }
      ],
      data: [
        { label: 'Grains', barA: 148000, barB: 18000, barC: 0, pct: 89 },
        { label: 'Oils', barA: 92000, barB: 24000, barC: 8500, pct: 74 },
        { label: 'Pulses', barA: 56000, barB: 12000, barC: 0, pct: 82 },
        { label: 'Spices', barA: 26000, barB: 0, barC: 0, pct: 100 }
      ]
    },
    spreadChart: {
      title: 'Stock level spread',
      subtitle: 'Products per quantity range',
      legend: [
        { label: 'Low (5–15)', color: '#f5b82e' },
        { label: 'Healthy (16+)', color: '#89dd8d' },
        { label: 'Out / Critical (<5)', color: '#fb5656' }
      ],
      data: [
        { label: 'Out (0)', count: 1, tone: 'red' },
        { label: 'Critical (1–4)', count: 1, tone: 'red' },
        { label: 'Low (5–15)', count: 2, tone: 'amber' },
        { label: 'Healthy (16–50)', count: 5, tone: 'green' },
        { label: 'High (50+)', count: 3, tone: 'green' }
      ]
    },
    table: {
      title: 'Products needing restock',
      subtitle: 'Out-of-stock first, then low stock · 4 sample items',
      tabs: [
        { key: 'All', label: 'All', count: 4 },
        { key: 'Out of Stock', label: 'Out of Stock', count: 1 },
        { key: 'Low Stock', label: 'Low Stock', count: 1 },
        { key: 'Healthy', label: 'Healthy', count: 2 }
      ],
      columns: ['Product', 'Category', 'SKU / HSN', 'Stock Value', 'Unit Price', 'Status', 'On Hand', 'Loose (kg)', 'Updated'],
      rows: [
        { id: 1, ref: 'Sunflower Oil 15L', secondary: 'Oils', account: 'SKU-OIL-015', primaryValue: 0, secondaryValue: 2150, status: 'Out of Stock', qtyLabel: '0 tins', extraMetric: 0, dateLabel: '2026-09-27' },
        { id: 2, ref: 'Toor Dal Premium 25kg', secondary: 'Pulses', account: 'SKU-DAL-025', primaryValue: 26400, secondaryValue: 3300, status: 'Low Stock', qtyLabel: '8 bags', extraMetric: 12.5, dateLabel: '2026-09-26' },
        { id: 3, ref: 'Sona Masoori Rice 25kg', secondary: 'Grains', account: 'SKU-RIC-025', primaryValue: 96000, secondaryValue: 1600, status: 'Healthy', qtyLabel: '60 bags', extraMetric: 18, dateLabel: '2026-09-25' },
        { id: 4, ref: 'Turmeric Powder 10kg', secondary: 'Spices', account: 'SKU-SPC-010', primaryValue: 44800, secondaryValue: 1400, status: 'Healthy', qtyLabel: '32 packs', extraMetric: 0, dateLabel: '2026-09-22' }
      ]
    }
  },
  quotes: {
    tab: 'quotes',
    dayFilter: 'Last 6 months',
    periodLabels: { start: 'Jul 2026', end: 'Dec 2026' },
    summary: {
      card1: {
        title: 'Quote pipeline',
        leftLabel: 'Total quoted',
        leftValue: 318400,
        leftSub: '24 quotes issued',
        rightLabel: 'Converted orders',
        rightValue: 214900,
        rightSub: '15 accepted',
        footerText: '14 customer accounts quoted'
      },
      card2: {
        title: 'Accepted value',
        value: 214900,
        sub: '15 won quotes · 14 accounts',
        metrics: [
          { label: 'Accepted', value: 214900, format: 'currency', tone: 'green' },
          { label: 'Pending', value: 78500, format: 'currency', tone: 'amber' },
          { label: 'Declined', value: 25000, format: 'currency', tone: 'red' },
          { label: 'GST Tax', value: 48569, format: 'currency', tone: 'neutral' }
        ]
      },
      card3: {
        title: 'Pipeline health',
        value: 24,
        sub: 'Quotes by response state',
        metrics: [
          { label: 'Accepted', value: 15, format: 'number', tone: 'green' },
          { label: 'Pending', value: 6, format: 'number', tone: 'amber' },
          { label: 'Declined', value: 3, format: 'number', tone: 'red' },
          { label: 'Avg quote', value: 13267, format: 'currency', tone: 'neutral' }
        ]
      },
      card4: {
        title: 'Win rate',
        pct: 62.5,
        sub: 'Accepted share of total quotes',
        tone: 'green',
        leftLabel: 'Avg / period',
        leftValue: 53067,
        rightLabel: 'Target range',
        rightValue: '40–100%'
      }
    },
    monthlyChart: {
      title: 'Quoted vs accepted by period',
      subtitle: 'Accepted next to pending · declined · win % on top',
      legend: [
        { key: 'barA', label: 'Accepted', color: '#8baac9' },
        { key: 'barB', label: 'Pending', color: '#9de3a0' },
        { key: 'barC', label: 'Declined', color: '#fc5c5c' }
      ],
      data: [
        { label: 'Jul 2026', barA: 42000, barB: 15000, barC: 0, pct: 74 },
        { label: 'Aug 2026', barA: 68900, barB: 22500, barC: 10000, pct: 68 },
        { label: 'Sep 2026', barA: 104000, barB: 41000, barC: 15000, pct: 65 }
      ]
    },
    spreadChart: {
      title: 'Quote size spread',
      subtitle: 'Quotes per ticket size',
      legend: [
        { label: 'Small (< ₹25K)', color: '#f5b82e' },
        { label: 'High value (₹25K+)', color: '#89dd8d' },
        { label: 'Declined', color: '#fb5656' }
      ],
      data: [
        { label: '< ₹5K', count: 4, tone: 'amber' },
        { label: '₹5K–₹25K', count: 9, tone: 'amber' },
        { label: '₹25K–₹1L', count: 7, tone: 'green' },
        { label: '₹1L+', count: 1, tone: 'green' },
        { label: 'Declined', count: 3, tone: 'red' }
      ]
    },
    table: {
      title: 'Quotes needing follow-up',
      subtitle: 'Pending first, then declined · 4 sample quotes',
      tabs: [
        { key: 'All', label: 'All', count: 4 },
        { key: 'Pending', label: 'Pending', count: 2 },
        { key: 'Accepted', label: 'Accepted', count: 1 },
        { key: 'Declined', label: 'Declined', count: 1 }
      ],
      columns: ['Quote', 'Order Ref', 'Customer', 'Total', 'Tax', 'Status', 'Subtotal', 'Valid Until'],
      rows: [
        { id: 1, ref: 'QT-1089', secondary: 'ORD-1089', account: 'Balaji Distributors', primaryValue: 48500, secondaryValue: 7398, status: 'Pending', extraMetric: 41102, dateLabel: '2026-10-15' },
        { id: 2, ref: 'QT-1087', secondary: 'Quotation', account: 'Metro Mart Retail', primaryValue: 30000, secondaryValue: 4576, status: 'Pending', extraMetric: 25424, dateLabel: '2026-10-12' },
        { id: 3, ref: 'QT-1084', secondary: 'Quotation', account: 'Deccan Cash & Carry', primaryValue: 25000, secondaryValue: 3814, status: 'Declined', extraMetric: 21186, dateLabel: '2026-10-08' },
        { id: 4, ref: 'QT-1081', secondary: 'ORD-1081', account: 'Sri Lakshmi Traders', primaryValue: 62400, secondaryValue: 9519, status: 'Accepted', extraMetric: 52881, dateLabel: '2026-10-20' }
      ]
    }
  }
}

export default function ReportingSection() {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState('billing')
  const [showFilterMenu, setShowFilterMenu] = useState(false)

  return (
    <section id="resources" className="ws-section ws-section--white ws-rpt-section" style={{ padding: '0 0 80px', scrollMarginTop: 72 }}>
      <div className="cds-inner">
        <div style={{ padding: '26px 32px' }}>
          <ReportsDashboardView
            activeTab={activeTab}
            onTabChange={setActiveTab}
            dayFilter="Last 6 months"
            onDayFilterChange={() => { }}
            customStart=""
            customEnd=""
            onCustomStartChange={() => { }}
            onCustomEndChange={() => { }}
            overview={SHOWCASE_DATA[activeTab]}
            onNavigateRoute={navigate}
            showFilterMenu={showFilterMenu}
            setShowFilterMenu={setShowFilterMenu}
            isLandingPreview
          />
        </div>
      </div>
    </section>
  )
}
