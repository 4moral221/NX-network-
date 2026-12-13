import { createClient } from '@/lib/supabase/server'
import { requireStaff } from '@/lib/staff-auth'
import { notFound } from 'next/navigation'
import PageHeader from '@/components/PageHeader'
import Badge from '@/components/Badge'
import Link from 'next/link'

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

function shortId(id: string) {
  return id ? `${id.slice(0, 8)}…` : '—'
}

interface PageProps {
  params: { code: string }
}

export default async function MerchantDetailPage({ params }: PageProps) {
  await requireStaff()
  const supabase = createClient()
  const { code } = params

  const [
    { data: merchant },
    { data: transactions },
    { count: pendingApps },
  ] = await Promise.all([
    supabase
      .from('users')
      .select(
        'id, merchant_code, name, franchise_tier, status, location, created_at'
      )
      .eq('merchant_code', code)
      .eq('role', 'merchant')
      .single(),

    supabase
      .from('transactions')
      .select(
        'transaction_code, customer_id, amount, nx_earned, nx_redeemed, status, created_at'
      )
      .eq('merchant_code', code)
      .order('created_at', { ascending: false })
      .limit(10),

    supabase
      .from('merchant_applications')
      .select('id', { count: 'exact', head: true })
      .eq('merchant_code', code)
      .eq('status', 'pending'),
  ])

  // Try to get pool data via RPC (best effort — may not exist)
  let poolCap: number | null = null
  let poolUsed: number | null = null

  const { data: capData } = await supabase.rpc('get_merchant_cap', {
    p_merchant_code: code,
  })
  if (capData !== null && capData !== undefined) poolCap = capData

  const { data: remainingData } = await supabase.rpc('get_remaining_pool', {
    p_merchant_code: code,
  })
  if (remainingData !== null && remainingData !== undefined && poolCap !== null) {
    poolUsed = poolCap - remainingData
  }

  if (!merchant) notFound()

  const utilPct =
    poolCap && poolUsed !== null ? Math.min(100, Math.round((poolUsed / poolCap) * 100)) : null

  return (
    <div>
      <div className="mb-6">
        <Link
          href="/dashboard/merchants"
          className="text-xs text-muted hover:text-ink inline-flex items-center gap-1 mb-3"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M8 2L4 6l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Back to Merchants
        </Link>
        <PageHeader
          title={merchant.name ?? code}
          subtitle={`Merchant code: ${code}`}
        />
      </div>

      {/* Merchant info card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <div className="bg-white rounded-lg border border-border shadow-sm p-6 lg:col-span-2">
          <h2 className="text-lg font-semibold text-ink mb-4">Merchant Info</h2>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
            <div>
              <dt className="text-muted text-xs uppercase tracking-wide mb-1">Code</dt>
              <dd className="font-mono font-medium text-ink">{merchant.merchant_code ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted text-xs uppercase tracking-wide mb-1">Status</dt>
              <dd><Badge status={merchant.status ?? 'inactive'} /></dd>
            </div>
            <div>
              <dt className="text-muted text-xs uppercase tracking-wide mb-1">Identity</dt>
              <dd className="font-mono text-xs text-muted" title={merchant.id}>
                {shortId(merchant.id)}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs uppercase tracking-wide mb-1">Tier</dt>
              <dd className="text-ink capitalize">{merchant.franchise_tier ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted text-xs uppercase tracking-wide mb-1">Location</dt>
              <dd className="text-ink">{merchant.location ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted text-xs uppercase tracking-wide mb-1">Member Since</dt>
              <dd className="text-ink">
                {merchant.created_at
                  ? new Date(merchant.created_at).toLocaleDateString('en-KE', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })
                  : '—'}
              </dd>
            </div>
          </dl>
        </div>

        {/* Pool utilisation */}
        <div className="bg-white rounded-lg border border-border shadow-sm p-6">
          <h2 className="text-lg font-semibold text-ink mb-4">Pool Utilisation</h2>
          {poolCap !== null && poolUsed !== null ? (
            <div>
              <div className="flex justify-between text-sm mb-2">
                <span className="text-muted">Used</span>
                <span className="font-medium text-ink">{utilPct}%</span>
              </div>
              {/* Progress bar */}
              <div className="w-full h-3 rounded-full bg-cream border border-border overflow-hidden">
                <div
                  className="h-full rounded-full bg-brand transition-all"
                  style={{ width: `${utilPct}%` }}
                />
              </div>
              <div className="flex justify-between text-xs text-muted mt-2">
                <span>{poolUsed.toLocaleString()} NX used</span>
                <span>{poolCap.toLocaleString()} NX cap</span>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">Pool data unavailable</p>
          )}

          {pendingApps !== null && pendingApps > 0 && (
            <div className="mt-4 pt-4 border-t border-border">
              <p className="text-xs text-muted mb-1">Pending Applications</p>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold text-ink">{pendingApps}</span>
                <Badge status="pending" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Action buttons */}
      <div className="bg-white rounded-lg border border-border shadow-sm p-6 mb-6">
        <h2 className="text-lg font-semibold text-ink mb-4">Actions</h2>
        <div className="flex flex-wrap gap-3">
          <button className="bg-brand hover:bg-brand-hover text-ink font-medium px-4 py-2 rounded-md text-sm transition-colors">
            Approve Merchant
          </button>
          <button className="border border-danger text-danger hover:bg-red-50 font-medium px-4 py-2 rounded-md text-sm transition-colors">
            Suspend Merchant
          </button>
          <button className="border border-border text-ink hover:bg-cream px-4 py-2 rounded-md text-sm transition-colors">
            Reset Pool
          </button>
          <button className="border border-border text-ink hover:bg-cream px-4 py-2 rounded-md text-sm transition-colors">
            Export Transactions
          </button>
        </div>
        <p className="text-xs text-muted mt-3">
          Note: Action buttons are placeholders pending backend integration.
        </p>
      </div>

      {/* Transaction history */}
      <div className="bg-white rounded-lg border border-border shadow-sm p-6">
        <h2 className="text-lg font-semibold text-ink mb-4">Recent Transactions</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-cream border-b border-border text-left">
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Code</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Customer</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Amount</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">NX Earned</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">NX Redeemed</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Status</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(transactions ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    No transactions found
                  </td>
                </tr>
              ) : (
                (transactions ?? []).map((txn) => (
                  <tr key={txn.transaction_code} className="hover:bg-cream/50">
                    <td className="px-4 py-3 font-mono text-xs">{txn.transaction_code}</td>
                    <td className="px-4 py-3 text-muted font-mono text-xs">
                      <Link
                        href={`/dashboard/customers/${txn.customer_id}`}
                        className="hover:text-brand underline decoration-brand/30"
                      >
                        {shortId(txn.customer_id)}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{formatKES(txn.amount ?? 0)}</td>
                    <td className="px-4 py-3 text-muted">{(txn.nx_earned ?? 0).toLocaleString()}</td>
                    <td className="px-4 py-3 text-muted">{(txn.nx_redeemed ?? 0).toLocaleString()}</td>
                    <td className="px-4 py-3"><Badge status={txn.status} /></td>
                    <td className="px-4 py-3 text-muted text-xs">{formatTime(txn.created_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
