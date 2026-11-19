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
    { data: allRequests, error: reqErr },
    { data: batchesAwaitingPrice, error: batchErr },
    { data: invoicesAwaitingSettlement, error: invErr },
  ] = await Promise.all([
    supabase
      .from('restock_requests')
      .select('id, status, merchant_code, sku_code, sku_name, quantity, variant_code, requested_at, source')
      .order('requested_at', { ascending: false }),

    supabase
      .from('restock_batches')
      .select('id, sku_code, variant_code, total_quantity, merchant_count, status, created_at')
      .is('offered_price', null)
      .order('created_at', { ascending: false }),

    supabase
      .from('restock_invoices')
      .select('id, merchant_code, invoice_amount, status, created_at')
      .in('status', ['quoted', 'accepted', 'pending'])
      .order('created_at', { ascending: false }),
  ])

  if (reqErr) console.error('Restock requests query error:', reqErr)
  if (batchErr) console.error('Restock batches query error:', batchErr)
  if (invErr) console.error('Restock invoices query error:', invErr)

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
              {(statusCounts[status] ?? 0).toLocaleString()}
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
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Batch ID</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">SKU</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Total Quantity</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Merchants</th>
                    <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(batchesAwaitingPrice ?? []).map((b) => (
                    <tr key={b.id} className="hover:bg-cream/50">
                      <td className="px-4 py-3 font-mono text-xs text-muted">#{b.id}</td>
                      <td className="px-4 py-3 font-medium text-ink">
                        {b.sku_code} {b.variant_code ? `(${b.variant_code})` : ''}
                      </td>
                      <td className="px-4 py-3">{(b.total_quantity ?? 0).toLocaleString()} units</td>
                      <td className="px-4 py-3">{b.merchant_count ?? 1}</td>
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
          <p className="text-xs text-muted mb-4">Invoices in quoted, accepted, or pending state</p>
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
                        #{inv.id}
                      </td>
                      <td className="px-4 py-3 font-medium text-ink">{inv.merchant_code}</td>
                      <td className="px-4 py-3">{formatKES(Number(inv.invoice_amount ?? 0))}</td>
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
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Item / SKU</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Variant</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Quantity</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Status</th>
                <th className="px-4 py-3 text-xs font-medium text-muted uppercase tracking-wide">Requested</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(allRequests ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted">
                    No restock requests
                  </td>
                </tr>
              ) : (
                (allRequests ?? []).map((r) => (
                  <tr key={r.id} className="hover:bg-cream/50">
                    <td className="px-4 py-3 font-mono text-xs text-muted">
                      #{r.id}
                    </td>
                    <td className="px-4 py-3 font-medium text-ink">{r.merchant_code}</td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-ink">{r.sku_name || r.sku_code || '—'}</span>
                      {r.sku_code && <span className="ml-1 text-xs text-muted font-mono">({r.sku_code})</span>}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">{r.variant_code || 'Standard'}</td>
                    <td className="px-4 py-3 font-semibold text-ink">
                      {(r.quantity ?? 0).toLocaleString()} units
                    </td>
                    <td className="px-4 py-3">
                      <Badge status={r.status} />
                    </td>
                    <td className="px-4 py-3 text-muted text-xs">{formatTime(r.requested_at)}</td>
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
