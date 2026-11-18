import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/PageHeader'
import MerchantsTable from '@/components/MerchantsTable'

export default async function MerchantsPage() {
  const supabase = createClient()

  const { data: merchants, error } = await supabase
    .from('users')
    .select(
      'id, merchant_code, full_name, business_name, phone, tier, status, location, created_at'
    )
    .eq('role', 'merchant')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching merchants:', error)
  }

  return (
    <div>
      <PageHeader
        title="Merchants"
        subtitle="All registered merchant accounts"
      />

      <div className="bg-white rounded-lg border border-border shadow-sm p-6">
        <MerchantsTable merchants={merchants ?? []} />
      </div>
    </div>
  )
}
