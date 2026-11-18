'use client'

import { useState, useMemo } from 'react'

export interface ConfigItem {
  key: string
  value: unknown
  description: string | null
  category: string | null
  updated_at: string | null
  updated_by: string | null
}

interface ConfigManagerProps {
  initialConfigs: ConfigItem[]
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

export default function ConfigManager({ initialConfigs }: ConfigManagerProps) {
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})

  // Distinct categories
  const categories = useMemo(() => {
    const set = new Set<string>()
    initialConfigs.forEach((c) => {
      if (c.category) set.add(c.category)
    })
    return Array.from(set)
  }, [initialConfigs])

  // Category counts
  const countsByCategory = useMemo(() => {
    const counts: Record<string, number> = { all: initialConfigs.length }
    initialConfigs.forEach((c) => {
      const cat = c.category || 'other'
      counts[cat] = (counts[cat] || 0) + 1
    })
    return counts
  }, [initialConfigs])

  // Filtered configs
  const filteredConfigs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return initialConfigs.filter((item) => {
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
  }, [initialConfigs, activeCategory, searchQuery])

  function handleCopy(key: string, value: unknown) {
    const text = typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)
    navigator.clipboard.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  function toggleExpand(key: string) {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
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
          {/* Quick chip preview for objects with simple primitives */}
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
            {initialConfigs.length}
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
                          <span>Copy Value</span>
                        )}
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

                  {/* Right Column: Interactive Value Presentation */}
                  <div className="lg:max-w-md w-full shrink-0 flex flex-col items-start lg:items-end justify-center">
                    {renderValue(item)}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Safety & Governance Notice */}
      <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-5 flex items-start gap-4">
        <span className="text-2xl">🛡️</span>
        <div className="space-y-1">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-900">
            Governance & Mutation Policy
          </h4>
          <p className="text-xs text-amber-800 leading-relaxed">
            All updates to live network configurations must undergo two-party validation via the{' '}
            <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-amber-300">
              nx_config_pending
            </code>{' '}
            staging workflow before applying to core operations, USSD sessions, or ledger settlements.
          </p>
        </div>
      </div>
    </div>
  )
}
