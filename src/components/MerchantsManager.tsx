'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import Badge from '@/components/Badge'
import {
  approveMerchantApplication,
  rejectMerchantApplication,
} from '@/app/dashboard/actions'

export interface MerchantItem {
  id: string
  merchant_code: string
  name?: string
  phone?: string
  franchise_tier?: string
  status?: string
  location?: string
  created_at?: string
}

export interface ApplicationItem {
  id: number
  phone: string
  business_name?: string
  location?: string
  status: string
  merchant_code?: string
  applied_at?: string
  national_id_display?: string
}

export interface ConsentItem {
  id: number
  user_phone: string
  consent_type: string
  version?: string
  channel?: string
  consented_at?: string
  revoked_at?: string
}

interface MerchantsManagerProps {
  merchants: MerchantItem[]
  applications: ApplicationItem[]
  consents: ConsentItem[]
}

export default function MerchantsManager({
  merchants,
  applications,
  consents,
}: MerchantsManagerProps) {
  const [activeTab, setActiveTab] = useState<'merchants' | 'applications' | 'consents'>('merchants')
  const [search, setSearch] = useState('')
  const [isPending, startTransition] = useTransition()
  const [actionMessage, setActionMessage] = useState<{ id: number; text: string; isError?: boolean } | null>(null)

  const pendingApps = applications.filter((a) => a.status === 'pending')

  // Filter active merchants
  const filteredMerchants = merchants.filter((m) => {
    const q = search.toLowerCase().trim()
    if (!q) return true
    return (
      m.merchant_code?.toLowerCase().includes(q) ||
      m.name?.toLowerCase().includes(q) ||
      m.phone?.toLowerCase().includes(q) ||
      m.location?.toLowerCase().includes(q)
    )
  })

  // Filter applications
  const filteredApps = pendingApps.filter((a) => {
    const q = search.toLowerCase().trim()
    if (!q) return true
    return (
      a.phone?.toLowerCase().includes(q) ||
      a.business_name?.toLowerCase().includes(q) ||
      a.location?.toLowerCase().includes(q)
    )
  })

  // Filter consents
  const filteredConsents = consents.filter((c) => {
    const q = search.toLowerCase().trim()
    if (!q) return true
    return (
      c.user_phone?.toLowerCase().includes(q) ||
      c.consent_type?.toLowerCase().includes(q) ||
      c.channel?.toLowerCase().includes(q)
    )
  })

  function handleApprove(app: ApplicationItem) {
    if (!confirm(`Approve application for "${app.business_name || app.phone}"?`)) return
    startTransition(async () => {
      const res = await approveMerchantApplication(app.id, app.phone, app.business_name || 'Merchant')
      if (res.success) {
        setActionMessage({ id: app.id, text: `✓ Approved! Code assigned: ${res.merchantCode}` })
      } else {
        setActionMessage({ id: app.id, text: `Error: ${res.error}`, isError: true })
      }
    })
  }

  function handleReject(app: ApplicationItem) {
    const reason = prompt('Optional rejection reason:', 'Application criteria not met')
    if (reason === null) return
    startTransition(async () => {
      const res = await rejectMerchantApplication(app.id, app.phone, reason)
      if (res.success) {
        setActionMessage({ id: app.id, text: 'Application rejected.' })
      } else {
        setActionMessage({ id: app.id, text: `Error: ${res.error}`, isError: true })
      }
    })
  }

  return (
    <div className="space-y-5">
      {/* Sleek Segmented Tab Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-3">
        <div className="flex items-center gap-2 bg-gray-100/80 p-1 rounded-xl">
          <button
            onClick={() => {
              setActiveTab('merchants')
              setSearch('')
            }}
            className={`px-4 py-2 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'merchants'
                ? 'bg-white text-ink shadow-sm font-semibold'
                : 'text-muted hover:text-ink'
            }`}
          >
            Active Merchants
            <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] bg-gray-200 text-ink">
              {merchants.length}
            </span>
          </button>

          <button
            onClick={() => {
              setActiveTab('applications')
              setSearch('')
            }}
            className={`px-4 py-2 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
              activeTab === 'applications'
                ? 'bg-white text-ink shadow-sm font-semibold'
                : 'text-muted hover:text-ink'
            }`}
          >
            Pending Registrations
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                pendingApps.length > 0
                  ? 'bg-amber-500 text-white animate-pulse'
                  : 'bg-gray-200 text-muted'
              }`}
            >
              {pendingApps.length}
            </span>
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
            Merchant Consents
            <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] bg-gray-200 text-ink">
              {consents.length}
            </span>
          </button>
        </div>

        {/* Quick Search */}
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

      {/* Global Status Banner for Actions */}
      {actionMessage && (
        <div
          className={`p-3 rounded-lg text-xs font-medium flex items-center justify-between ${
            actionMessage.isError
              ? 'bg-red-50 text-red-800 border border-red-200'
              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
          }`}
        >
          <span>{actionMessage.text}</span>
          <button
            onClick={() => setActionMessage(null)}
            className="text-muted hover:text-ink ml-3"
          >
            ✕
          </button>
        </div>
      )}

      {/* TAB 1: ACTIVE MERCHANTS */}
      {activeTab === 'merchants' && (
        <div className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/80 border-b border-border text-left">
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Code
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Name / Business
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Phone
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Tier
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Location
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider text-right">
                    Joined
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredMerchants.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-muted text-xs">
                      No merchants found.
                    </td>
                  </tr>
                ) : (
                  filteredMerchants.map((m) => (
                    <tr key={m.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-4 py-3">
                        <Link
                          href={`/dashboard/merchants/${m.merchant_code}`}
                          className="font-mono text-xs font-bold text-ink hover:text-brand underline decoration-brand/40 underline-offset-2"
                        >
                          {m.merchant_code}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-medium text-ink text-xs">
                        {m.name || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-muted">
                        {m.phone || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-block px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                          {m.franchise_tier || 'BASIC'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <Badge status={m.status ?? 'active'} />
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {m.location || 'Nairobi Central'}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted text-right">
                        {m.created_at
                          ? new Date(m.created_at).toLocaleDateString('en-KE', {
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

      {/* TAB 2: PENDING REGISTRATION APPLICATIONS */}
      {activeTab === 'applications' && (
        <div className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="p-4 bg-amber-50/50 border-b border-border flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-amber-900">
              Applications Awaiting Review ({filteredApps.length})
            </span>
            <span className="text-xs text-muted">Review credentials and activate merchant accounts</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/80 border-b border-border text-left">
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Business Name
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Phone
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Location
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    National ID
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Applied
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider text-right">
                    Review Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredApps.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-muted text-xs">
                      No pending merchant registration applications at this time.
                    </td>
                  </tr>
                ) : (
                  filteredApps.map((app) => (
                    <tr key={app.id} className="hover:bg-amber-50/30 transition-colors">
                      <td className="px-4 py-3">
                        <span className="font-semibold text-xs text-ink">
                          {app.business_name || 'New Merchant'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-muted">
                        {app.phone}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {app.location || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-muted">
                        {app.national_id_display || '••••••••'}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {app.applied_at
                          ? new Date(app.applied_at).toLocaleDateString('en-KE', {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleApprove(app)}
                            disabled={isPending}
                            className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-medium shadow-sm transition disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => handleReject(app)}
                            disabled={isPending}
                            className="px-3 py-1 bg-gray-100 hover:bg-red-50 hover:text-red-700 text-muted rounded text-xs font-medium transition disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CONSENT QUEUE */}
      {activeTab === 'consents' && (
        <div className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/80 border-b border-border text-left">
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wider">
                    Phone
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
                      No merchant consent records found.
                    </td>
                  </tr>
                ) : (
                  filteredConsents.map((c) => (
                    <tr key={c.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-4 py-3 font-mono text-xs text-ink font-semibold">
                        {c.user_phone}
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
