'use client'

import { useState, useMemo } from 'react'
import Badge from './Badge'

// ─── Types ──────────────────────────────────────────────────────────────────
interface RestockRequest {
  id: number
  status: string
  merchant_code: string
  sku_code: string
  sku_name: string | null
  quantity: number
  variant_code: string | null
  requested_at: string
  source: string | null
}

interface RestockBatch {
  id: number
  sku_code: string
  variant_code: string | null
  total_quantity: number
  merchant_count: number
  status: string
  created_at: string
  offered_price: number | null
}

interface RestockInvoice {
  id: number
  merchant_code: string
  nx_paid: number
  cash_due: number
  status: string
  created_at: string
}

interface RestockTabsProps {
  requests: RestockRequest[]
  batches: RestockBatch[]
  invoices: RestockInvoice[]
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function formatKES(amount: number) {
  return `KES ${amount.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString('en-KE', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// ─── Tabs ───────────────────────────────────────────────────────────────────
type TabKey = 'requests' | 'batches' | 'invoices'

const tabs: { key: TabKey; label: string; icon: string }[] = [
  { key: 'requests', label: 'Requests', icon: '📦' },
  { key: 'batches', label: 'Batches', icon: '📋' },
  { key: 'invoices', label: 'Invoices', icon: '💰' },
]

export default function RestockTabs({ requests, batches, invoices }: RestockTabsProps) {
  const [activeTab, setActiveTab] = useState<TabKey>('requests')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [sourceFilter, setSourceFilter] = useState<string>('all')

  // ── Unique values for filter dropdowns ──
  const requestStatuses = useMemo(
    () => Array.from(new Set(requests.map((r) => r.status).filter(Boolean))).sort(),
    [requests]
  )
  const requestSources = useMemo(
    () => Array.from(new Set(requests.map((r) => r.source).filter(Boolean) as string[])).sort(),
    [requests]
  )
  const batchStatuses = useMemo(
    () => Array.from(new Set(batches.map((b) => b.status).filter(Boolean))).sort(),
    [batches]
  )
  const invoiceStatuses = useMemo(
    () => Array.from(new Set(invoices.map((inv) => inv.status).filter(Boolean))).sort(),
    [invoices]
  )

  // ── Current statuses for the active tab ──
  const currentStatuses =
    activeTab === 'requests'
      ? requestStatuses
      : activeTab === 'batches'
        ? batchStatuses
        : invoiceStatuses

  // ── Filter logic ──
  const q = search.toLowerCase().trim()

  const filteredRequests = useMemo(() => {
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false
      if (sourceFilter !== 'all' && r.source !== sourceFilter) return false
      if (q) {
        const hay = `${r.merchant_code} ${r.sku_name ?? ''} ${r.sku_code} ${r.variant_code ?? ''} ${r.source ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [requests, statusFilter, sourceFilter, q])

  const filteredBatches = useMemo(() => {
    return batches.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false
      if (q) {
        const hay = `${b.sku_code} ${b.variant_code ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [batches, statusFilter, q])

  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false
      if (q) {
        const hay = `${inv.merchant_code} ${inv.id}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [invoices, statusFilter, q])

  // Reset filters when switching tabs
  function switchTab(tab: TabKey) {
    setActiveTab(tab)
    setStatusFilter('all')
    setSourceFilter('all')
    setSearch('')
  }

  return (
    <div>
      {/* ── Tab bar ── */}
      <div className="flex border-b border-border mb-6">
        {tabs.map((tab) => {
          const count =
            tab.key === 'requests'
              ? requests.length
              : tab.key === 'batches'
                ? batches.length
                : invoices.length
          return (
            <button
              key={tab.key}
              onClick={() => switchTab(tab.key)}
              className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tab.key
                  ? 'border-brand text-ink'
                  : 'border-transparent text-muted hover:text-ink hover:border-border'
              }`}
            >
              <span>{tab.icon}</span>
              {tab.label}
              <span
                className={`ml-1 text-xs px-1.5 py-0.5 rounded-full ${
                  activeTab === tab.key
                    ? 'bg-brand text-ink'
                    : 'bg-gray-100 text-muted'
                }`}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── Search + Filters ── */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <svg
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
          >
            <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5" />
            <path d="M11 11l3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              activeTab === 'requests'
                ? 'Search merchant, SKU, variant…'
                : activeTab === 'batches'
                  ? 'Search SKU, variant…'
                  : 'Search merchant, invoice ID…'
            }
            className="w-full pl-9 pr-3 py-2 text-sm border border-border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand placeholder:text-muted/60"
          />
        </div>

        {/* Status filter */}
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand text-ink"
        >
          <option value="all">All statuses</option>
          {currentStatuses.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>

        {/* Source filter — only on Requests tab */}
        {activeTab === 'requests' && (
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand text-ink"
          >
            <option value="all">All sources</option>
            {requestSources.map((s) => (
              <option key={s} value={s}>
                {s.toUpperCase()}
              </option>
            ))}
          </select>
        )}

        {/* Result count */}
        <span className="text-xs text-muted ml-auto">
          {activeTab === 'requests' && `${filteredRequests.length} of ${requests.length}`}
          {activeTab === 'batches' && `${filteredBatches.length} of ${batches.length}`}
          {activeTab === 'invoices' && `${filteredInvoices.length} of ${invoices.length}`}
          {' results'}
        </span>
      </div>

      {/* ── Table content ── */}
      <div className="bg-white rounded-lg border border-border shadow-sm overflow-hidden">
        {activeTab === 'requests' && <RequestsTable rows={filteredRequests} />}
        {activeTab === 'batches' && <BatchesTable rows={filteredBatches} />}
        {activeTab === 'invoices' && <InvoicesTable rows={filteredInvoices} />}
      </div>
    </div>
  )
}

// ─── Sub-tables ─────────────────────────────────────────────────────────────

function RequestsTable({ rows }: { rows: RestockRequest[] }) {
  if (rows.length === 0) {
    return <EmptyState message="No restock requests match your filters" />
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-cream border-b border-border text-left">
            <Th>ID</Th>
            <Th>Merchant</Th>
            <Th>Item / SKU</Th>
            <Th>Variant</Th>
            <Th>Qty</Th>
            <Th>Source</Th>
            <Th>Status</Th>
            <Th>Requested</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-cream/50 transition-colors">
              <td className="px-4 py-3 font-mono text-xs text-muted">#{r.id}</td>
              <td className="px-4 py-3 font-medium text-ink">{r.merchant_code}</td>
              <td className="px-4 py-3">
                <span className="font-medium text-ink">{r.sku_name || r.sku_code || '—'}</span>
                {r.sku_code && <span className="ml-1 text-xs text-muted font-mono">({r.sku_code})</span>}
              </td>
              <td className="px-4 py-3 text-xs text-muted">{r.variant_code || 'Standard'}</td>
              <td className="px-4 py-3 font-semibold text-ink">{(r.quantity ?? 0).toLocaleString()}</td>
              <td className="px-4 py-3">
                {r.source && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-gray-100 text-muted uppercase tracking-wide">
                    {r.source}
                  </span>
                )}
              </td>
              <td className="px-4 py-3"><Badge status={r.status} /></td>
              <td className="px-4 py-3 text-muted text-xs">{formatTime(r.requested_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function BatchesTable({ rows }: { rows: RestockBatch[] }) {
  if (rows.length === 0) {
    return <EmptyState message="No batches match your filters" />
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-cream border-b border-border text-left">
            <Th>Batch ID</Th>
            <Th>SKU</Th>
            <Th>Variant</Th>
            <Th>Total Qty</Th>
            <Th>Merchants</Th>
            <Th>Offered Price</Th>
            <Th>Status</Th>
            <Th>Created</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((b) => (
            <tr key={b.id} className="hover:bg-cream/50 transition-colors">
              <td className="px-4 py-3 font-mono text-xs text-muted">#{b.id}</td>
              <td className="px-4 py-3 font-medium text-ink">{b.sku_code}</td>
              <td className="px-4 py-3 text-xs text-muted">{b.variant_code || '—'}</td>
              <td className="px-4 py-3 font-semibold text-ink">{(b.total_quantity ?? 0).toLocaleString()} units</td>
              <td className="px-4 py-3">{b.merchant_count ?? 1}</td>
              <td className="px-4 py-3">
                {b.offered_price != null
                  ? formatKES(b.offered_price)
                  : <span className="text-amber-600 text-xs font-medium">⏳ Awaiting</span>
                }
              </td>
              <td className="px-4 py-3"><Badge status={b.status} /></td>
              <td className="px-4 py-3 text-muted text-xs">{formatTime(b.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function InvoicesTable({ rows }: { rows: RestockInvoice[] }) {
  if (rows.length === 0) {
    return <EmptyState message="No invoices match your filters" />
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-cream border-b border-border text-left">
            <Th>Invoice</Th>
            <Th>Merchant</Th>
            <Th>NX Paid</Th>
            <Th>Cash Due</Th>
            <Th>Status</Th>
            <Th>Created</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((inv) => (
            <tr key={inv.id} className="hover:bg-cream/50 transition-colors">
              <td className="px-4 py-3 font-mono text-xs text-muted">#{inv.id}</td>
              <td className="px-4 py-3 font-medium text-ink">{inv.merchant_code}</td>
              <td className="px-4 py-3 font-semibold text-ink">{formatKES(Number(inv.nx_paid ?? 0))}</td>
              <td className="px-4 py-3 text-muted">{formatKES(Number(inv.cash_due ?? 0))}</td>
              <td className="px-4 py-3"><Badge status={inv.status} /></td>
              <td className="px-4 py-3 text-muted text-xs">{formatTime(inv.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ─── Shared sub-components ──────────────────────────────────────────────────

function Th({ children }: { children: React.ReactNode }) {
  return (
    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
      {children}
    </th>
  )
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="px-4 py-12 text-center">
      <p className="text-sm text-muted">{message}</p>
    </div>
  )
}
