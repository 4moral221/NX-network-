import { createClient } from '@/lib/supabase/server'
import { requireStaff } from '@/lib/staff-auth'
import PageHeader from '@/components/PageHeader'
import StatCard from '@/components/StatCard'
import Badge from '@/components/Badge'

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

function shortId(id: string | null) {
  return id ? `${id.slice(0, 8)}…` : '—'
}

export default async function DashboardPage() {
  await requireStaff()
  const supabase = createClient()

  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)

  const [
    { data: todayTxns },
    { data: activeMerchantsRaw },
    { data: activeCustomersRaw },
    { count: pendingRecovery },
    { data: ledger },
    { data: recentTxns },
    { data: alerts },
  ] = await Promise.all([
    supabase
      .from('transactions')
      .select('amount, nx_redeemed, nx_earned')
      .eq('status', 'confirmed')
      .gte('created_at', todayStart.toISOString()),

    supabase
      .from('transactions')
      .select('merchant_code')
      .gte('created_at', sevenDaysAgo.toISOString()),

    supabase
      .from('transactions')
      .select('customer_id')
      .gte('created_at', sevenDaysAgo.toISOString()),

    supabase
      .from('nx_recovery_requests')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'manual_review'),

    supabase
      .from('ledger_entries')
      .select('source, entry_type, amount'),

    supabase
      .from('transactions')
      .select(
        'transaction_code, customer_id, merchant_code, amount, nx_redeemed, nx_earned, status, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(10),

    supabase
      .from('nx_logs')
      .select('event_type, severity, created_at, metadata')
      .in('severity', ['ERROR', 'CRITICAL'])
      .gte('created_at', oneDayAgo.toISOString())
      .order('created_at', { ascending: false })
      .limit(20),
  ])

  // Compute stats
  const txnCount = todayTxns?.length ?? 0
  const totalVolume = todayTxns?.reduce((s, t) => s + (t.amount ?? 0), 0) ?? 0
  const totalRedeemed = todayTxns?.reduce((s, t) => s + (t.nx_redeemed ?? 0), 0) ?? 0
  const totalEarned = todayTxns?.reduce((s, t) => s + (t.nx_earned ?? 0), 0) ?? 0

  const uniqueMerchants = new Set(
    (activeMerchantsRaw ?? []).map((r) => r.merchant_code).filter(Boolean)
  ).size

  const uniqueCustomers = new Set(
    (activeCustomersRaw ?? []).map((r) => r.customer_id).filter(Boolean)
  ).size

  const nxCirculation =
    (ledger ?? []).reduce((sum, e) => {
      const amt = e.amount ?? 0
      return e.entry_type === 'credit' ? sum + amt : sum - amt
    }, 0)

  const platformFees =
    (ledger ?? [])
      .filter((e) => e.source === 'nx_fee' && e.entry_type === 'credit')
      .reduce((s, e) => s + (e.amount ?? 0), 0)

  const alertList = alerts ?? []
  const txnList = recentTxns ?? []

  return (
    <div>
      <PageHeader
        title="Operations Overview"
        subtitle={`Today · ${new Date().toLocaleDateString('en-KE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`}
      />

      {/* Stat cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
        <StatCard
          title="Txns Today"
          value={txnCount.toLocaleString()}
          subtitle="confirmed"
        />
        <StatCard
          title="KES Volume"
          value={`KES ${(totalVolume / 1000).toFixed(1)}k`}
          subtitle="today"
        />
        <StatCard
          title="Active Merchants"
          value={uniqueMerchants.toLocaleString()}
          subtitle="last 7 days"
        />
        <StatCard
          title="Active Customers"
          value={uniqueCustomers.toLocaleString()}
          subtitle="last 7 days"
        />
      </div>

      {/* Ledger health */}
      <div className="bg-white rounded-lg border border-border shadow-sm p-6 mb-6">
        <h2 className="text-lg font-semibold text-ink mb-4">Ledger Health</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
          <div>
            <p className="text-xs text-muted uppercase tracking-wide mb-1">NX in Circulation</p>
            <p
              className="text-xl font-bold text-ink"
              style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
            >
              {nxCirculation.toLocaleString()} NX
            </p>
          </div>
          <div>
            <p className="text-xs text-muted uppercase tracking-wide mb-1">Platform Fees Collected</p>
            <p
              className="text-xl font-bold text-ink"
              style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
            >
              {formatKES(platformFees)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted uppercase tracking-wide mb-1">Pending Recovery</p>
            <div className="flex items-center gap-2 mt-1">
              <p
                className="text-xl font-bold text-ink"
                style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
              >
                {(pendingRecovery ?? 0).toLocaleString()}
              </p>
              {(pendingRecovery ?? 0) > 0 && (
                <Badge status="manual_review" />
              )}
            </div>
          </div>
        </div>

        {/* NX earned vs redeemed today */}
        <div className="mt-5 pt-5 border-t border-border grid grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-muted uppercase tracking-wide mb-1">NX Earned Today</p>
            <p className="text-base font-semibold text-ink">{totalEarned.toLocaleString()} NX</p>
          </div>
          <div>
            <p className="text-xs text-muted uppercase tracking-wide mb-1">NX Redeemed Today</p>
            <p className="text-base font-semibold text-ink">{totalRedeemed.toLocaleString()} NX</p>
          </div>
        </div>
      </div>

      {/* Alerts */}
      <div className="bg-white rounded-lg border border-border shadow-sm p-6 mb-6">
        <h2 className="text-lg font-semibold text-ink mb-4">
          Alerts{' '}
          <span className="text-sm font-normal text-muted">(last 24h)</span>
        </h2>
        {alertList.length === 0 ? (
          <p className="text-sm text-muted py-4 text-center">
            ✓ No alerts in the last 24 hours
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-cream border-b border-border text-left">
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                    Event
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                    Severity
                  </th>
                  <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                    Time
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {alertList.map((alert, i) => (
                  <tr key={i} className="hover:bg-cream/50">
                    <td className="px-4 py-3 font-mono text-xs text-ink">
                      {alert.event_type}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
                          alert.severity === 'CRITICAL'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {alert.severity}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted text-xs">
                      {formatTime(alert.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent transactions */}
      <div className="bg-white rounded-lg border border-border shadow-sm p-6">
        <h2 className="text-lg font-semibold text-ink mb-4">Recent Transactions</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-cream border-b border-border text-left">
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                  Code
                </th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                  Customer
                </th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                  Merchant
                </th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                  Amount
                </th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                  NX Redeemed
                </th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                  Status
                </th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">
                  Time
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {txnList.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    No transactions yet today
                  </td>
                </tr>
              ) : (
                txnList.map((txn) => (
                  <tr key={txn.transaction_code} className="hover:bg-cream/50">
                    <td className="px-4 py-3 font-mono text-xs text-ink">
                      {txn.transaction_code}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      <span className="font-mono text-xs" title={txn.customer_id ?? undefined}>
                        {shortId(txn.customer_id)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink font-medium">
                      {txn.merchant_code}
                    </td>
                    <td className="px-4 py-3 text-ink">
                      {formatKES(txn.amount ?? 0)}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {(txn.nx_redeemed ?? 0).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <Badge status={txn.status} />
                    </td>
                    <td className="px-4 py-3 text-muted text-xs">
                      {formatTime(txn.created_at)}
                    </td>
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
