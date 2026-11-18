import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/PageHeader'
import Badge from '@/components/Badge'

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

export default async function RestockPage() {
  const supabase = createClient()

  const [
    { data: allRequests },
    { data: batchesAwaitingPrice },
    { data: invoicesAwaitingSettlement },
  ] = await Promise.all([
    supabase
      .from('restock_requests')
      .select('id, status, merchant_code, amount_requested, created_at')
      .order('created_at', { ascending: false }),

    supabase
      .from('restock_batches')
      .select('id, merchant_code, nx_amount, created_at, batch_code')
      .is('offered_price', null)
      .order('created_at', { ascending: false }),

    supabase
      .from('restock_invoices')
      .select('id, merchant_code, amount, status, created_at, invoice_code')
      .in('status', ['quoted', 'accepted'])
      .order('created_at', { ascending: false }),
  ])

  // Group requests by status
  const statusCounts: Record<string, number> = {}
  for (const r of allRequests ?? []) {
    const s = r.status ?? 'unknown'
    statusCounts[s] = (statusCounts[s] ?? 0) + 1
  }

  const statusOrder = ['pending', 'quoted', 'accepted', 'fulfilled', 'cancelled']
  const sortedStatuses = [
    ...statusOrder.filter((s) => statusCounts[s] !== undefined),
    ...Object.keys(statusCounts).filter((s) => !statusOrder.includes(s)),
  ]

  return (
    <div>
      <PageHeader
        title="Restock Pipeline"
        subtitle="NX restock requests, batches, and invoices"
      />

      {/* Pipeline status summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        {sortedStatuses.map((status) => (
          <div
            key={status}
            className="bg-white rounded-lg border border-border shadow-sm p-5 border-l-4 border-l-brand"
          >
            <p className="text-xs text-muted uppercase tracking-wide mb-2">{status}</p>
            <p
              className="text-2xl font-bold text-ink"
              style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
            >
              {statusCounts[status].toLocaleString()}
            </p>
            <p className="text-xs text-muted mt-1">requests</p>
          </div>
        ))}
        {sortedStatuses.length === 0 && (
          <div className="col-span-4 bg-white rounded-lg border border-border shadow-sm p-6">
            <p className="text-sm text-muted text-center">No restock requests found</p>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
        {/* Batches awaiting price */}
        <div className="bg-white rounded-lg border border-border shadow-sm p-6">
          <h2 className="text-lg font-semibold text-ink mb-1">Awaiting Price</h2>
          <p className="text-xs text-muted mb-4">Batches with no offered price set</p>
          {(batchesAwaitingPrice ?? []).length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">
              ✓ All batches have prices set
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-cream border-b border-border text-left">
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Batch</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Merchant</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">NX Amount</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(batchesAwaitingPrice ?? []).map((b) => (
                    <tr key={b.id} className="hover:bg-cream/50">
                      <td className="px-4 py-3 font-mono text-xs text-muted">{b.batch_code ?? String(b.id).slice(0, 8)}</td>
                      <td className="px-4 py-3 font-medium text-ink">{b.merchant_code}</td>
                      <td className="px-4 py-3">{(b.nx_amount ?? 0).toLocaleString()} NX</td>
                      <td className="px-4 py-3 text-muted text-xs">{formatTime(b.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Invoices awaiting settlement */}
        <div className="bg-white rounded-lg border border-border shadow-sm p-6">
          <h2 className="text-lg font-semibold text-ink mb-1">Awaiting Settlement</h2>
          <p className="text-xs text-muted mb-4">Invoices in quoted or accepted state</p>
          {(invoicesAwaitingSettlement ?? []).length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">
              ✓ No invoices pending settlement
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-cream border-b border-border text-left">
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Invoice</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Merchant</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Amount</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Status</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(invoicesAwaitingSettlement ?? []).map((inv) => (
                    <tr key={inv.id} className="hover:bg-cream/50">
                      <td className="px-4 py-3 font-mono text-xs text-muted">
                        {inv.invoice_code ?? String(inv.id).slice(0, 8)}
                      </td>
                      <td className="px-4 py-3 font-medium text-ink">{inv.merchant_code}</td>
                      <td className="px-4 py-3">{formatKES(inv.amount ?? 0)}</td>
                      <td className="px-4 py-3"><Badge status={inv.status} /></td>
                      <td className="px-4 py-3 text-muted text-xs">{formatTime(inv.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* All requests */}
      <div className="bg-white rounded-lg border border-border shadow-sm p-6">
        <h2 className="text-lg font-semibold text-ink mb-4">All Restock Requests</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-cream border-b border-border text-left">
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">ID</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Merchant</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Amount Requested</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Status</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(allRequests ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted">
                    No restock requests
                  </td>
                </tr>
              ) : (
                (allRequests ?? []).map((r) => (
                  <tr key={r.id} className="hover:bg-cream/50">
                    <td className="px-4 py-3 font-mono text-xs text-muted">
                      {String(r.id).slice(0, 8)}…
                    </td>
                    <td className="px-4 py-3 font-medium text-ink">{r.merchant_code}</td>
                    <td className="px-4 py-3">
                      {(r.amount_requested ?? 0).toLocaleString()} NX
                    </td>
                    <td className="px-4 py-3">
                      <Badge status={r.status} />
                    </td>
                    <td className="px-4 py-3 text-muted text-xs">{formatTime(r.created_at)}</td>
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
