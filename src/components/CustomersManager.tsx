'use client'

import { useState } from 'react'
import Link from 'next/link'
import Badge from '@/components/Badge'

export interface CustomerAggregated {
  customer_id: string
  last_seen: string
  total_transactions: number
  total_spent: number
}

export interface TransactionItem {
  id?: number | string
  transaction_code: string
  customer_id: string | null
  merchant_code?: string
  amount: number
  nx_earned?: number
  nx_redeemed?: number
  status: string
  created_at: string
}

export interface CustomerConsentItem {
  id: number
  user_id: string | null
  consent_type: string
  version?: string
  channel?: string
  consented_at?: string
  revoked_at?: string
}

interface CustomersManagerProps {
  customers: CustomerAggregated[]
  transactions: TransactionItem[]
  consents: CustomerConsentItem[]
}

function formatKES(amount: number) {
  return `KES ${amount.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// Identity is a UUID; show a short reference, never a full personal identifier.
function shortId(id: string | null) {
  return id ? `${id.slice(0, 8)}…` : '—'
}

export default function CustomersManager({
  customers,
  transactions,
  consents,
}: CustomersManagerProps) {
  const [activeTab, setActiveTab] = useState<'customers' | 'transactions' | 'consents'>('customers')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')

  // Counts for transactions
  const expiredCount = transactions.filter((t) => t.status === 'expired').length
  const pendingCount = transactions.filter((t) => t.status === 'pending').length
  const confirmedCount = transactions.filter((t) => t.status === 'confirmed').length
  const rejectedCount = transactions.filter((t) => t.status === 'rejected_by_merchant').length

  // Filter customers
  const filteredCustomers = customers.filter((c) => {
    const q = search.toLowerCase().trim()
    if (!q) return true
    return c.customer_id.toLowerCase().includes(q)
  })

  // Filter transactions
  const filteredTransactions = transactions.filter((t) => {
    const q = search.toLowerCase().trim()
    const matchesQuery =
      !q ||
      t.transaction_code?.toLowerCase().includes(q) ||
      t.customer_id?.toLowerCase().includes(q) ||
      t.merchant_code?.toLowerCase().includes(q)

    const matchesStatus = statusFilter === 'all' || t.status === statusFilter
    return matchesQuery && matchesStatus
  })

  // Filter consents
  const filteredConsents = consents.filter((c) => {
    const q = search.toLowerCase().trim()
    if (!q) return true
    return (
      c.user_id?.toLowerCase().includes(q) ||
      c.consent_type?.toLowerCase().includes(q) ||
      c.channel?.toLowerCase().includes(q)
    )
  })

  return (
    <div className="space-y-5">
      {/* Segmented Tab Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-3">
        <div className="flex items-center gap-2 bg-gray-100/80 p-1 rounded-xl">
          <button
            onClick={() => {
              setActiveTab('customers')
              setSearch('')
            }}
            className={`px-4 py-2 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'customers'
                ? 'bg-white text-ink shadow-sm font-semibold'
                : 'text-muted hover:text-ink'
            }`}
          >
            Active Customers
            <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] bg-gray-200 text-ink">
              {customers.length}
            </span>
          </button>

          <button
            onClick={() => {
              setActiveTab('transactions')
              setSearch('')
            }}
            className={`px-4 py-2 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
              activeTab === 'transactions'
                ? 'bg-white text-ink shadow-sm font-semibold'
                : 'text-muted hover:text-ink'
            }`}
          >
            Transaction Status Queue
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-gray-200 text-ink">
              {transactions.length}
            </span>
            {expiredCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-red-100 text-red-800 font-semibold" title={`${expiredCount} expired transactions`}>
                {expiredCount} exp
              </span>
            )}
          </button>

          <button
            onClick={() => {
              setActiveTab('consents')
              setSearch('')
            }}
            className={`px-4 py-2 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'consents'
                ? 'bg-white text-ink shadow-sm font-semibold'
                : 'text-muted hover:text-ink'
            }`}
          >
            Consent Queue
            <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] bg-gray-200 text-ink">
              {consents.length}
            </span>
          </button>
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-64">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${activeTab}…`}
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-border rounded-lg text-ink focus:outline-none focus:ring-2 focus:ring-brand"
          />
          <svg
            className="absolute left-2.5 top-2 w-3.5 h-3.5 text-muted pointer-events-none"
            viewBox="0 0 16 16"
            fill="none"
          >
            <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5" />
            <path d="M11 11L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </div>
      </div>

      {/* TAB 1: ACTIVE CUSTOMERS */}
      {activeTab === 'customers' && (
        <div className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/80 border-b border-border text-left">
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Customer Identity
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider text-right">
                    Transactions (30d)
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider text-right">
                    Total Volume
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider text-right">
                    Last Seen
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-muted text-xs">
                      No customer activity found.
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((c) => (
                    <tr key={c.customer_id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-4 py-3 font-mono text-xs">
                        <Link
                          href={`/dashboard/customers/${c.customer_id}`}
                          className="font-bold text-ink hover:text-brand underline decoration-brand/40 underline-offset-2"
                        >
                          <span title={c.customer_id}>{shortId(c.customer_id)}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted text-right font-mono">
                        {c.total_transactions}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-ink text-right">
                        {formatKES(c.total_spent)}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted text-right">
                        {new Date(c.last_seen).toLocaleDateString('en-KE', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: TRANSACTION STATUS QUEUE (CONFIRMED, EXPIRED, REJECTED, PENDING) */}
      {activeTab === 'transactions' && (
        <div className="bg-white rounded-xl border border-border shadow-sm overflow-hidden space-y-3">
          {/* Status Sub-filter Chips */}
          <div className="p-3 bg-gray-50/70 border-b border-border flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted font-medium mr-1">Filter Status:</span>
            <button
              onClick={() => setStatusFilter('all')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition ${
                statusFilter === 'all'
                  ? 'bg-ink text-white'
                  : 'bg-white border border-border text-muted hover:text-ink'
              }`}
            >
              All ({transactions.length})
            </button>
            <button
              onClick={() => setStatusFilter('confirmed')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition flex items-center gap-1 ${
                statusFilter === 'confirmed'
                  ? 'bg-ink text-white'
                  : 'bg-white border border-border text-muted hover:text-ink'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Confirmed ({confirmedCount})
            </button>
            <button
              onClick={() => setStatusFilter('expired')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition flex items-center gap-1 ${
                statusFilter === 'expired'
                  ? 'bg-red-700 text-white font-bold'
                  : 'bg-red-50 text-red-800 border border-red-200 hover:bg-red-100'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse" />
              Expired ({expiredCount})
            </button>
            <button
              onClick={() => setStatusFilter('rejected_by_merchant')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition ${
                statusFilter === 'rejected_by_merchant'
                  ? 'bg-ink text-white'
                  : 'bg-white border border-border text-muted hover:text-ink'
              }`}
            >
              Rejected ({rejectedCount})
            </button>
            {pendingCount > 0 && (
              <button
                onClick={() => setStatusFilter('pending')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition ${
                  statusFilter === 'pending'
                    ? 'bg-amber-600 text-white font-bold'
                    : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                }`}
              >
                Pending ({pendingCount})
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/50 border-b border-border text-left">
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    TX Code
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Customer
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Merchant
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider text-right">
                    Amount
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider text-right">
                    Timestamp
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted text-xs">
                      No transactions match this status filter.
                    </td>
                  </tr>
                ) : (
                  filteredTransactions.map((tx) => (
                    <tr
                      key={tx.transaction_code}
                      className={`hover:bg-gray-50/50 transition-colors ${
                        tx.status === 'expired' ? 'bg-red-50/20' : ''
                      }`}
                    >
                      <td className="px-4 py-3 font-mono text-xs font-bold text-ink">
                        {tx.transaction_code}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted">
                        <Link
                          href={tx.customer_id ? `/dashboard/customers/${tx.customer_id}` : '#'}
                          className="hover:text-brand underline decoration-brand/30"
                        >
                          <span title={tx.customer_id ?? undefined}>{shortId(tx.customer_id)}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted">
                        {tx.merchant_code ? (
                          <Link
                            href={`/dashboard/merchants/${tx.merchant_code}`}
                            className="hover:text-brand underline decoration-brand/30"
                          >
                            {tx.merchant_code}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-ink text-right">
                        {formatKES(tx.amount)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge status={tx.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-muted text-right">
                        {new Date(tx.created_at).toLocaleString('en-KE', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CUSTOMER CONSENTS */}
      {activeTab === 'consents' && (
        <div className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/80 border-b border-border text-left">
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Customer Identity
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Consent Type
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Version
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Channel
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider text-right">
                    Consented At
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredConsents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted text-xs">
                      No customer consent records found.
                    </td>
                  </tr>
                ) : (
                  filteredConsents.map((c) => (
                    <tr key={c.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-4 py-3 font-mono text-xs text-ink font-semibold">
                        <Link
                          href={c.user_id ? `/dashboard/customers/${c.user_id}` : '#'}
                          className="hover:text-brand underline decoration-brand/30"
                        >
                          <span title={c.user_id ?? undefined}>{shortId(c.user_id)}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-xs text-ink font-medium capitalize">
                        {c.consent_type?.replace(/_/g, ' ')}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-muted">
                        v{c.version || '1.0'}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted uppercase font-mono">
                        {c.channel || 'USSD'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block px-2 py-0.5 text-[10px] font-semibold rounded ${
                            c.revoked_at
                              ? 'bg-red-100 text-red-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {c.revoked_at ? 'Revoked' : 'Active'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted text-right">
                        {c.consented_at
                          ? new Date(c.consented_at).toLocaleDateString('en-KE', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })
                          : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
