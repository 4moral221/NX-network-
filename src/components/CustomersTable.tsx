'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'

interface Customer {
  customer_phone: string
  last_seen: string
  total_transactions: number
  total_spent: number
}

interface CustomersTableProps {
  customers: Customer[]
}

function formatKES(amount: number) {
  return `KES ${amount.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString('en-KE', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function maskPhone(phone: string) {
  if (!phone) return '—'
  return `...${phone.slice(-6)}`
}

export default function CustomersTable({ customers }: CustomersTableProps) {
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    if (!q) return customers
    return customers.filter((c) => c.customer_phone?.toLowerCase().includes(q))
  }, [customers, search])

  return (
    <div>
      {/* Search */}
      <div className="mb-4">
        <input
          type="search"
          placeholder="Search by phone number…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand bg-white w-full max-w-sm"
        />
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-cream border-b border-border text-left">
              <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                Phone
              </th>
              <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                Last Seen
              </th>
              <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                Total Txns
              </th>
              <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                Total Spent
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-muted">
                  {search ? `No customers matching "${search}"` : 'No customers found'}
                </td>
              </tr>
            ) : (
              filtered.map((c) => (
                <tr key={c.customer_phone} className="hover:bg-cream/50">
                  <td className="px-4 py-3">
                    <Link
                      href={`/dashboard/customers/${encodeURIComponent(c.customer_phone)}`}
                      className="text-brand hover:underline font-medium"
                    >
                      {maskPhone(c.customer_phone)}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {c.last_seen ? formatTime(c.last_seen) : '—'}
                  </td>
                  <td className="px-4 py-3 text-ink font-medium">
                    {c.total_transactions.toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-ink">
                    {formatKES(c.total_spent)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted mt-3">
        Showing {filtered.length} of {customers.length} customer{customers.length !== 1 ? 's' : ''}
      </p>
    </div>
  )
}
