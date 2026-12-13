import { createClient } from '@/lib/supabase/server'
import { requireStaff } from '@/lib/staff-auth'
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
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function shortId(id: string | null) {
  return id ? `${id.slice(0, 8)}…` : '—'
}

interface PageProps {
  params: { id: string }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function CustomerDetailPage({ params }: PageProps) {
  await requireStaff()
  const supabase = createClient()
  const customerId = decodeURIComponent(params.id)
  const validId = UUID_RE.test(customerId)

  const [
    { data: userRecord },
    { data: ledgerEntries },
    { data: transactions },
    { data: recoveryRequests },
  ] = await Promise.all([
    validId
      ? supabase
          .from('users')
          .select('id, merchant_code, role, status, created_at, franchise_tier')
          .eq('id', customerId)
          .maybeSingle()
      : Promise.resolve({ data: null }),

    validId
      ? supabase
          .from('ledger_entries')
          .select('id, entry_type, amount, source, reference, expires_at, created_at')
          .eq('account_id', customerId)
          .order('created_at', { ascending: false })
          .limit(20)
      : Promise.resolve({ data: null }),

    validId
      ? supabase
          .from('transactions')
          .select(
            'transaction_code, merchant_code, amount, nx_earned, nx_redeemed, status, created_at'
          )
          .eq('customer_id', customerId)
          .order('created_at', { ascending: false })
          .limit(10)
      : Promise.resolve({ data: null }),

    // Staff-only table with restricted column grants: select safe columns only
    // (no phone ciphertexts, no legacy reviewer text fields).
    validId
      ? supabase
          .from('nx_recovery_requests')
          .select('id, status, created_at, verified_at, completed_at')
          .eq('user_id', customerId)
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: null }),
  ])

  // NX balance via the staff-scoped RPC: it verifies the live staff session
  // and rejects non-staff callers. The old arbitrary-user RPC is not used.
  let nxBalance: number | null = null
  if (validId) {
    const { data: balData } = await supabase.rpc('get_staff_customer_balance', {
      p_user_id: customerId,
    })
    if (balData !== null && balData !== undefined) nxBalance = balData
  }

  if (!validId) {
    return (
      <div>
        <PageHeader title="Invalid customer" subtitle="Customer id must be a UUID" />
      </div>
    )
  }

  return (
    <div>
      <div className="mb-6">
        <Link
          href="/dashboard/customers"
          className="text-xs text-muted hover:text-ink inline-flex items-center gap-1 mb-3"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M8 2L4 6l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Back to Customers
        </Link>
        <PageHeader
          title={`Customer ${shortId(customerId)}`}
          subtitle={customerId}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        {/* Customer info */}
        <div className="bg-white rounded-lg border border-border shadow-sm p-6">
          <h2 className="text-lg font-semibold text-ink mb-4">Profile</h2>
          {userRecord ? (
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-muted text-xs uppercase tracking-wide mb-0.5">Name</dt>
                <dd className="text-ink font-medium">
                  {userRecord.merchant_code
                    ? `Merchant ${userRecord.merchant_code}`
                    : `Customer ${shortId(userRecord.id)}`}
                </dd>
              </div>
              <div>
                <dt className="text-muted text-xs uppercase tracking-wide mb-0.5">Identity</dt>
                <dd className="text-ink font-mono text-xs" title={userRecord.id}>
                  {shortId(userRecord.id)}
                </dd>
              </div>
              <div>
                <dt className="text-muted text-xs uppercase tracking-wide mb-0.5">Status</dt>
                <dd><Badge status={userRecord.status ?? 'inactive'} /></dd>
              </div>
              <div>
                <dt className="text-muted text-xs uppercase tracking-wide mb-0.5">Member Since</dt>
                <dd className="text-muted">
                  {userRecord.created_at
                    ? new Date(userRecord.created_at).toLocaleDateString('en-KE', {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                      })
                    : '—'}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-muted">No registered user record for this identity.</p>
          )}
        </div>

        {/* NX Balance */}
        <div className="bg-white rounded-lg border border-border shadow-sm p-6">
          <h2 className="text-lg font-semibold text-ink mb-4">NX Balance</h2>
          {nxBalance !== null ? (
            <div>
              <p
                className="text-4xl font-bold text-brand"
                style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
              >
                {nxBalance.toLocaleString()}
              </p>
              <p className="text-sm text-muted mt-1">NX tokens</p>
            </div>
          ) : (
            <p className="text-sm text-muted">Balance unavailable</p>
          )}
        </div>

        {/* Recovery requests */}
        <div className="bg-white rounded-lg border border-border shadow-sm p-6">
          <h2 className="text-lg font-semibold text-ink mb-4">Recovery Requests</h2>
          {(recoveryRequests ?? []).length === 0 ? (
            <p className="text-sm text-muted">No recovery requests</p>
          ) : (
            <div className="space-y-3">
              {(recoveryRequests ?? []).map((r) => (
                <div
                  key={r.id}
                  className="text-sm border border-border rounded-md p-3"
                >
                  <div className="flex items-center justify-between mb-1">
                    <Badge status={r.status} />
                    <span className="text-xs text-muted">{formatTime(r.created_at)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Ledger entries */}
      <div className="bg-white rounded-lg border border-border shadow-sm p-6 mb-6">
        <h2 className="text-lg font-semibold text-ink mb-4">Ledger Entries</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-cream border-b border-border text-left">
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">ID</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Type</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Amount</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Source</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Reference</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Expires</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(ledgerEntries ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    No ledger entries found
                  </td>
                </tr>
              ) : (
                (ledgerEntries ?? []).map((entry) => (
                  <tr key={entry.id} className="hover:bg-cream/50">
                    <td className="px-4 py-3 font-mono text-xs text-muted">
                      {String(entry.id).slice(0, 8)}…
                    </td>
                    <td className="px-4 py-3">
                      <Badge status={entry.entry_type} />
                    </td>
                    <td className="px-4 py-3 font-medium text-ink">
                      {(entry.amount ?? 0).toLocaleString()} NX
                    </td>
                    <td className="px-4 py-3 text-muted capitalize">
                      {entry.source ?? '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">
                      {entry.reference ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-muted text-xs">
                      {entry.expires_at ? formatTime(entry.expires_at) : '—'}
                    </td>
                    <td className="px-4 py-3 text-muted text-xs">
                      {formatTime(entry.created_at)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Transaction history */}
      <div className="bg-white rounded-lg border border-border shadow-sm p-6">
        <h2 className="text-lg font-semibold text-ink mb-4">Transaction History</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-cream border-b border-border text-left">
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Code</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Merchant</th>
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
                    <td className="px-4 py-3 text-ink font-medium">{txn.merchant_code}</td>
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
