import { createClient } from '@/lib/supabase/server'
import { requireStaff } from '@/lib/staff-auth'
import PageHeader from '@/components/PageHeader'
import RestockTabs from '@/components/RestockTabs'

export default async function RestockPage() {
  await requireStaff()
  const supabase = createClient()

  const [
    { data: allRequests, error: reqErr },
    { data: allBatches, error: batchErr },
    { data: allInvoices, error: invErr },
  ] = await Promise.all([
    supabase
      .from('restock_requests')
      .select('id, status, merchant_code, sku_code, sku_name, quantity, variant_code, requested_at, source')
      .order('requested_at', { ascending: false }),

    supabase
      .from('restock_batches')
      .select('id, sku_code, variant_code, total_quantity, merchant_count, status, created_at, offered_price')
      .order('created_at', { ascending: false }),

    supabase
      .from('restock_invoices')
      .select('id, merchant_code, nx_paid, cash_due, status, created_at')
      .order('created_at', { ascending: false }),
  ])

  if (reqErr) console.error('Restock requests query error:', reqErr)
  if (batchErr) console.error('Restock batches query error:', batchErr)
  if (invErr) console.error('Restock invoices query error:', invErr)

  // Status summary cards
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

      {/* Tabbed content with search & filters */}
      <RestockTabs
        requests={allRequests ?? []}
        batches={allBatches ?? []}
        invoices={allInvoices ?? []}
      />
    </div>
  )
}
