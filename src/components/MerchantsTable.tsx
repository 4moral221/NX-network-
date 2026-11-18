'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import Badge from '@/components/Badge'

interface Merchant {
  id: string
  merchant_code: string
  full_name?: string
  business_name?: string
  phone?: string
  tier?: string
  status?: string
  location?: string
  created_at?: string
}

interface MerchantsTableProps {
  merchants: Merchant[]
}

export default function MerchantsTable({ merchants }: MerchantsTableProps) {
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    if (!q) return merchants
    return merchants.filter(
      (m) =>
        m.merchant_code?.toLowerCase().includes(q) ||
        m.full_name?.toLowerCase().includes(q) ||
        m.business_name?.toLowerCase().includes(q) ||
        m.phone?.toLowerCase().includes(q)
    )
  }, [merchants, search])

  return (
    <div>
      {/* Search */}
      <div className="mb-4">
        <input
          type="search"
          placeholder="Search by name, code, or phone…"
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
                Code
              </th>
              <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                Name
              </th>
              <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                Tier
              </th>
              <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                Status
              </th>
              <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                Location
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted">
                  {search ? `No merchants matching "${search}"` : 'No merchants found'}
                </td>
              </tr>
            ) : (
              filtered.map((m) => (
                <tr key={m.id} className="hover:bg-cream/50">
                  <td className="px-4 py-3">
                    <Link
                      href={`/dashboard/merchants/${m.merchant_code}`}
                      className="font-mono text-xs text-brand hover:underline font-medium"
                    >
                      {m.merchant_code}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-ink font-medium">
                    {m.business_name ?? m.full_name ?? '—'}
                  </td>
                  <td className="px-4 py-3 text-muted capitalize">
                    {m.tier ?? '—'}
                  </td>
                  <td className="px-4 py-3">
                    <Badge status={m.status ?? 'inactive'} />
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {m.location ?? '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted mt-3">
        Showing {filtered.length} of {merchants.length} merchant{merchants.length !== 1 ? 's' : ''}
      </p>
    </div>
  )
}
