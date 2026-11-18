import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/PageHeader'
import CustomersTable from '@/components/CustomersTable'

export default async function CustomersPage() {
  const supabase = createClient()

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  const { data: rawRows, error } = await supabase
    .from('transactions')
    .select('customer_phone, amount, created_at')
    .gte('created_at', thirtyDaysAgo.toISOString())
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching customers:', error)
  }

  // Aggregate per phone
  const map = new Map<
    string,
    { customer_phone: string; last_seen: string; total_transactions: number; total_spent: number }
  >()

  for (const row of rawRows ?? []) {
    const phone = row.customer_phone
    if (!phone) continue
    const existing = map.get(phone)
    if (!existing) {
      map.set(phone, {
        customer_phone: phone,
        last_seen: row.created_at,
        total_transactions: 1,
        total_spent: row.amount ?? 0,
      })
    } else {
      existing.total_transactions += 1
      existing.total_spent += row.amount ?? 0
      if (row.created_at > existing.last_seen) {
        existing.last_seen = row.created_at
      }
    }
  }

  const customers = Array.from(map.values()).sort(
    (a, b) => new Date(b.last_seen).getTime() - new Date(a.last_seen).getTime()
  )

  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle="Active customers in the last 30 days"
      />

      <div className="bg-white rounded-lg border border-border shadow-sm p-6">
        <CustomersTable customers={customers} />
      </div>
    </div>
  )
}
