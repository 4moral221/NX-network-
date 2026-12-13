'use client'

import { useState, useMemo, useTransition } from 'react'
import { updateConfigParameter } from '@/app/dashboard/actions'

export interface ConfigItem {
  key: string
  value: unknown
  description: string | null
  category: string | null
  updated_at: string | null
  updated_by: string | null
}

export interface AuditLogItem {
  id: number
  agent_staff_id: string | null
  action: string
  target_id: string
  details?: Record<string, unknown> | null
  created_at: string
}

interface ConfigManagerProps {
  initialConfigs: ConfigItem[]
  auditLogs?: AuditLogItem[]
}

const CATEGORY_META: Record<
  string,
  { label: string; badgeClass: string; borderClass: string; icon: string }
> = {
  financial: {
    label: 'Financial & Tiers',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
    borderClass: 'border-l-amber-500',
    icon: '💰',
  },
  security: {
    label: 'Security & Auth',
    badgeClass: 'bg-blue-100 text-blue-900 border-blue-200',
    borderClass: 'border-l-blue-500',
    icon: '🔒',
  },
  alerts: {
    label: 'Alert Thresholds',
    badgeClass: 'bg-rose-100 text-rose-900 border-rose-200',
    borderClass: 'border-l-rose-500',
    icon: '🔔',
  },
  operational: {
    label: 'Operational Flags',
    badgeClass: 'bg-purple-100 text-purple-900 border-purple-200',
    borderClass: 'border-l-purple-500',
    icon: '⚙️',
  },
}

function formatRelativeTime(iso: string | null) {
  if (!iso) return 'Never'
  try {
    const d = new Date(iso)
    return d.toLocaleDateString('en-KE', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

export default function ConfigManager({
  initialConfigs,
  auditLogs = [],
}: ConfigManagerProps) {
  const [configs, setConfigs] = useState<ConfigItem[]>(initialConfigs)
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})

  // Edit Modal State
  const [editingItem, setEditingItem] = useState<ConfigItem | null>(null)
  const [editValueStr, setEditValueStr] = useState<string>('')
  const [editError, setEditError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)

  // Distinct categories
  const categories = useMemo(() => {
    const set = new Set<string>()
    configs.forEach((c) => {
      if (c.category) set.add(c.category)
    })
    return Array.from(set)
  }, [configs])

  // Category counts
  const countsByCategory = useMemo(() => {
    const counts: Record<string, number> = { all: configs.length }
    configs.forEach((c) => {
      const cat = c.category || 'other'
      counts[cat] = (counts[cat] || 0) + 1
    })
    return counts
  }, [configs])

  // Filtered configs
  const filteredConfigs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return configs.filter((item) => {
      const matchesCat = activeCategory === 'all' || item.category === activeCategory
      if (!matchesCat) return false
      if (!query) return true

      const valStr =
        typeof item.value === 'object' ? JSON.stringify(item.value) : String(item.value)
      return (
        item.key.toLowerCase().includes(query) ||
        (item.description && item.description.toLowerCase().includes(query)) ||
        valStr.toLowerCase().includes(query)
      )
    })
  }, [configs, activeCategory, searchQuery])

  function handleCopy(key: string, value: unknown) {
    const text = typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)
    navigator.clipboard.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  function toggleExpand(key: string) {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function openEditModal(item: ConfigItem) {
    setEditingItem(item)
    setEditError(null)
    if (typeof item.value === 'object' && item.value !== null) {
      setEditValueStr(JSON.stringify(item.value, null, 2))
    } else {
      setEditValueStr(String(item.value))
    }
  }

  function handleSaveEdit() {
    if (!editingItem) return
    setEditError(null)

    let parsedNewValue: unknown = editValueStr
    const origType = typeof editingItem.value

    if (origType === 'boolean') {
      parsedNewValue = editValueStr === 'true'
    } else if (origType === 'number') {
      const num = Number(editValueStr)
      if (isNaN(num)) {
        setEditError('Please enter a valid numeric value.')
        return
      }
      parsedNewValue = num
    } else if (origType === 'object' && editingItem.value !== null) {
      try {
        parsedNewValue = JSON.parse(editValueStr)
      } catch (err) {
        setEditError('Invalid JSON format: ' + (err as Error).message)
        return
      }
    }

    startTransition(async () => {
      const res = await updateConfigParameter(
        editingItem.key,
        parsedNewValue,
        editingItem.value
      )

      if (res.success) {
        setConfigs((prev) =>
          prev.map((c) =>
            c.key === editingItem.key
              ? {
                  ...c,
                  value: parsedNewValue,
                  updated_at: new Date().toISOString(),
                }
              : c
          )
        )
        setActionSuccess(`✓ Updated ${editingItem.key} successfully! Logged to audit trail.`)
        setEditingItem(null)
        setTimeout(() => setActionSuccess(null), 5000)
      } else {
        setEditError(res.error || 'Failed to update configuration parameter.')
      }
    })
  }

  // Render smart value representation
  function renderValue(item: ConfigItem) {
    const { key, value } = item

    if (typeof value === 'boolean') {
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider ${
            value
              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
              : 'bg-gray-100 text-gray-700 border border-gray-300'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${value ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'}`}
          />
          {value ? 'Enabled' : 'Disabled'}
        </span>
      )
    }

    if (typeof value === 'number') {
      let extra = ''
      if (key.includes('rate') && value <= 1) {
        extra = ` (${(value * 100).toFixed(0)}%)`
      } else if (key.includes('amount') || key.includes('kes')) {
        extra = ` KES`
      }

      return (
        <div className="flex items-center gap-2">
          <span className="font-mono text-base font-bold text-ink bg-amber-50 border border-amber-200 px-3 py-1 rounded-lg">
            {value.toLocaleString()}
            {extra && <span className="text-amber-700 font-medium ml-1 text-xs">{extra}</span>}
          </span>
        </div>
      )
    }

    if (typeof value === 'string') {
      return (
        <span className="font-mono text-sm font-semibold text-ink bg-gray-50 border border-border px-3 py-1 rounded-lg">
          &quot;{value}&quot;
        </span>
      )
    }

    if (typeof value === 'object' && value !== null) {
      const isExpanded = !!expandedKeys[key]
      const entries = Object.entries(value)

      return (
        <div className="w-full space-y-2">
          <div className="flex flex-wrap gap-1.5 max-w-xl">
            {entries.slice(0, 4).map(([k, v]) => (
              <span
                key={k}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-border rounded text-xs font-mono"
              >
                <span className="text-muted">{k}:</span>
                <span className="font-semibold text-ink">
                  {typeof v === 'object' ? '{…}' : String(v)}
                </span>
              </span>
            ))}
            {entries.length > 4 && (
              <span className="text-xs text-muted font-mono self-center px-1">
                +{entries.length - 4} more
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => toggleExpand(key)}
              className="text-xs text-brand hover:text-brand-hover font-medium flex items-center gap-1 focus:outline-none"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                className={`transition-transform duration-150 ${isExpanded ? 'rotate-180' : ''}`}
                fill="none"
              >
                <path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              {isExpanded ? 'Hide Raw JSON' : 'View Full JSON'}
            </button>
          </div>

          {isExpanded && (
            <pre className="mt-2 p-3 bg-ink text-amber-300 rounded-lg text-xs font-mono overflow-x-auto max-h-60 border border-border/20 shadow-inner">
              {JSON.stringify(value, null, 2)}
            </pre>
          )}
        </div>
      )
    }

    return (
      <span className="font-mono text-sm text-ink bg-gray-50 px-2 py-1 rounded">
        {String(value)}
      </span>
    )
  }

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {actionSuccess && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-medium flex items-center justify-between">
          <span>{actionSuccess}</span>
          <button onClick={() => setActionSuccess(null)} className="text-muted hover:text-ink">
            ✕
          </button>
        </div>
      )}

      {/* Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-lg border border-border shadow-sm p-5 border-l-4 border-l-brand">
          <p className="text-xs font-medium text-muted uppercase tracking-wide mb-1">
            Total Rules
          </p>
          <p
            className="text-3xl font-bold text-ink"
            style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
          >
            {configs.length}
          </p>
          <p className="text-xs text-muted mt-1">Live in Supabase</p>
        </div>

        <div className="bg-white rounded-lg border border-border shadow-sm p-5 border-l-4 border-l-amber-500">
          <p className="text-xs font-medium text-muted uppercase tracking-wide mb-1">
            Financial & Tiers
          </p>
          <p
            className="text-3xl font-bold text-amber-700"
            style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
          >
            {countsByCategory['financial'] || 0}
          </p>
          <p className="text-xs text-muted mt-1">Rates, ceilings, pools</p>
        </div>

        <div className="bg-white rounded-lg border border-border shadow-sm p-5 border-l-4 border-l-blue-500">
          <p className="text-xs font-medium text-muted uppercase tracking-wide mb-1">
            Security Gates
          </p>
          <p
            className="text-3xl font-bold text-blue-700"
            style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
          >
            {countsByCategory['security'] || 0}
          </p>
          <p className="text-xs text-muted mt-1">OTP & PIN lockouts</p>
        </div>

        <div className="bg-white rounded-lg border border-border shadow-sm p-5 border-l-4 border-l-rose-500">
          <p className="text-xs font-medium text-muted uppercase tracking-wide mb-1">
            Alert Thresholds
          </p>
          <p
            className="text-3xl font-bold text-rose-700"
            style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
          >
            {countsByCategory['alerts'] || 0}
          </p>
          <p className="text-xs text-muted mt-1">Slack incident triggers</p>
        </div>
      </div>

      {/* Control Bar: Categories & Search */}
      <div className="bg-white rounded-xl border border-border p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Category Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setActiveCategory('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeCategory === 'all'
                ? 'bg-ink text-white shadow-sm'
                : 'bg-gray-100 text-muted hover:bg-gray-200'
            }`}
          >
            All Parameters ({countsByCategory['all']})
          </button>

          {categories.map((cat) => {
            const meta = CATEGORY_META[cat] || {
              label: cat,
              badgeClass: 'bg-gray-100 text-gray-800',
              icon: '📌',
            }
            const isActive = activeCategory === cat

            return (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-brand text-ink font-semibold shadow-sm'
                    : 'bg-gray-100 text-muted hover:bg-gray-200'
                }`}
              >
                <span>{meta.icon}</span>
                <span className="capitalize">{meta.label}</span>
                <span className="opacity-70 text-[11px]">({countsByCategory[cat] || 0})</span>
              </button>
            )
          })}
        </div>

        {/* Search Input */}
        <div className="relative w-full md:w-72">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search parameter or description..."
            className="w-full pl-9 pr-4 py-2 text-xs bg-cream/40 border border-border rounded-lg text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-brand focus:bg-white"
          />
          <svg
            className="absolute left-3 top-2.5 w-3.5 h-3.5 text-muted pointer-events-none"
            viewBox="0 0 16 16"
            fill="none"
          >
            <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5" />
            <path d="M11 11L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-2.5 text-xs text-muted hover:text-ink"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Main Parameters List */}
      <div className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
        <div className="px-6 py-4 bg-gray-50/70 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">
              Live Network Rules ({filteredConfigs.length})
            </span>
          </div>
          <span className="text-[11px] text-muted">
            Synced from <code className="font-mono text-ink">public.nx_config</code>
          </span>
        </div>

        {filteredConfigs.length === 0 ? (
          <div className="p-12 text-center text-muted text-sm">
            No configuration parameters match your search or filter.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filteredConfigs.map((item) => {
              const meta = CATEGORY_META[item.category || ''] || {
                label: item.category || 'General',
                badgeClass: 'bg-gray-100 text-gray-800 border-gray-200',
                borderClass: 'border-l-gray-300',
                icon: '📌',
              }

              return (
                <div
                  key={item.key}
                  className={`p-6 border-l-4 ${meta.borderClass} hover:bg-gray-50/40 transition-colors flex flex-col lg:flex-row lg:items-start justify-between gap-6`}
                >
                  {/* Left Column: Metadata & Descriptions */}
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-ink bg-gray-100 px-2.5 py-1 rounded-md border border-border">
                        {item.key}
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${meta.badgeClass}`}
                      >
                        <span>{meta.icon}</span>
                        <span>{meta.label}</span>
                      </span>

                      <button
                        onClick={() => handleCopy(item.key, item.value)}
                        className="text-xs text-muted hover:text-ink flex items-center gap-1 border border-border/80 px-2 py-0.5 rounded bg-white hover:bg-gray-50 transition"
                        title="Copy value to clipboard"
                      >
                        {copiedKey === item.key ? (
                          <span className="text-emerald-600 font-medium">✓ Copied!</span>
                        ) : (
                          <span>Copy</span>
                        )}
                      </button>

                      {/* EDIT ACTION BUTTON */}
                      <button
                        onClick={() => openEditModal(item)}
                        className="text-xs text-brand hover:text-brand-hover font-semibold flex items-center gap-1 border border-brand/30 px-2 py-0.5 rounded bg-amber-50/60 hover:bg-amber-100/70 transition"
                      >
                        ✎ Edit Value
                      </button>
                    </div>

                    {item.description && (
                      <p className="text-xs text-muted leading-relaxed font-normal">
                        {item.description}
                      </p>
                    )}

                    <div className="flex items-center gap-4 text-[11px] text-muted/70 pt-1">
                      <span>Updated: {formatRelativeTime(item.updated_at)}</span>
                      {item.updated_by && <span>By: {item.updated_by}</span>}
                    </div>
                  </div>

                  {/* Right Column: Value Representation */}
                  <div className="lg:max-w-md w-full shrink-0 flex flex-col items-start lg:items-end justify-center">
                    {renderValue(item)}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* RECENT AUDIT TRAIL LOGS (UNCLUTTERED) */}
      {auditLogs.length > 0 && (
        <div className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="px-6 py-4 bg-gray-50/70 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-ink">
                Audit Trail — Recent Config Changes ({auditLogs.length})
              </span>
            </div>
            <span className="text-xs text-muted font-mono">public.ops_audit_logs</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50/40 border-b border-border text-left">
                  <th className="px-4 py-2.5 font-medium text-muted uppercase">Operator</th>
                  <th className="px-4 py-2.5 font-medium text-muted uppercase">Action</th>
                  <th className="px-4 py-2.5 font-medium text-muted uppercase">Parameter</th>
                  <th className="px-4 py-2.5 font-medium text-muted uppercase">Change Details</th>
                  <th className="px-4 py-2.5 font-medium text-muted uppercase text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {auditLogs.slice(0, 10).map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-2.5 font-mono text-muted" title={log.agent_staff_id ?? undefined}>
                      {log.agent_staff_id ? `${log.agent_staff_id.slice(0, 8)}…` : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-ink">{log.action}</td>
                    <td className="px-4 py-2.5 font-mono text-brand font-bold">{log.target_id}</td>
                    <td className="px-4 py-2.5 font-mono text-muted max-w-xs truncate">
                      {log.details ? JSON.stringify(log.details) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-muted text-right">
                      {new Date(log.created_at).toLocaleString('en-KE')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* EDIT PARAMETER MODAL */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-border shadow-2xl max-w-lg w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-ink text-white flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">Edit Configuration Parameter</h3>
                <p className="text-xs font-mono text-amber-300 mt-0.5">{editingItem.key}</p>
              </div>
              <button
                onClick={() => setEditingItem(null)}
                className="text-white/60 hover:text-white text-base"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4">
              {editingItem.description && (
                <p className="text-xs text-muted leading-relaxed">
                  {editingItem.description}
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-1.5">
                  Value ({typeof editingItem.value})
                </label>

                {typeof editingItem.value === 'boolean' ? (
                  <select
                    value={editValueStr}
                    onChange={(e) => setEditValueStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brand font-mono"
                  >
                    <option value="true">true (Enabled)</option>
                    <option value="false">false (Disabled)</option>
                  </select>
                ) : typeof editingItem.value === 'object' && editingItem.value !== null ? (
                  <textarea
                    rows={8}
                    value={editValueStr}
                    onChange={(e) => setEditValueStr(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-border rounded-lg bg-gray-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand"
                  />
                ) : (
                  <input
                    type={typeof editingItem.value === 'number' ? 'number' : 'text'}
                    step="any"
                    value={editValueStr}
                    onChange={(e) => setEditValueStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-brand font-mono"
                  />
                )}
              </div>

              {editError && (
                <p className="p-2.5 bg-red-50 border border-red-200 text-red-700 rounded-lg text-xs">
                  {editError}
                </p>
              )}

              <p className="text-[11px] text-muted">
                🛡️ This update will immediately be audited in <code className="font-mono text-ink">ops_audit_logs</code> with your operator credentials.
              </p>
            </div>

            {/* Modal Actions */}
            <div className="px-6 py-3 bg-gray-50 border-t border-border flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="px-4 py-2 text-xs font-medium text-muted hover:text-ink rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={isPending}
                className="px-4 py-2 text-xs font-semibold bg-brand hover:bg-brand-hover text-ink rounded-lg shadow-sm transition disabled:opacity-50"
              >
                {isPending ? 'Saving...' : 'Save & Record Audit'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
