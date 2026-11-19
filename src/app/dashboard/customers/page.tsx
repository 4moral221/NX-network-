import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/PageHeader'
import CustomersManager, {
  type CustomerAggregated,
  type TransactionItem,
  type CustomerConsentItem,
} from '@/components/CustomersManager'

export const dynamic = 'force-dynamic'

export default async function CustomersPage() {
  const supabase = createClient()

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  const [
    { data: rawRows, error: txErr },
    { data: allTxns, error: allTxErr },
    { data: rawConsents, error: consentsErr },
  ] = await Promise.all([
    supabase
      .from('transactions')
      .select('customer_phone, amount, created_at')
      .gte('created_at', thirtyDaysAgo.toISOString())
      .order('created_at', { ascending: false }),

    supabase
      .from('transactions')
      .select('transaction_code, customer_phone, merchant_code, amount, status, created_at')
      .order('created_at', { ascending: false })
      .limit(200),

    supabase
      .from('user_consents')
      .select('id, user_phone, consent_type, version, channel, consented_at, revoked_at')
      .order('consented_at', { ascending: false })
      .limit(50),
  ])

  if (txErr) console.error('Error fetching customers transactions:', txErr)
  if (allTxErr) console.error('Error fetching transaction queue:', allTxErr)
  if (consentsErr) console.error('Error fetching customer consents:', consentsErr)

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

  const customers: CustomerAggregated[] = Array.from(map.values()).sort(
    (a, b) => new Date(b.last_seen).getTime() - new Date(a.last_seen).getTime()
  )

  const transactions: TransactionItem[] = (allTxns as TransactionItem[]) ?? []
  const consents: CustomerConsentItem[] = (rawConsents as CustomerConsentItem[]) ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        subtitle="Customer transaction activity, status queues (including expired & pending), and consent records"
      />

      <CustomersManager
        customers={customers}
        transactions={transactions}
        consents={consents}
      />
    </div>
  )
}
