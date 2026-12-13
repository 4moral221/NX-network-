import { createClient } from '@/lib/supabase/server'
import { requireStaff } from '@/lib/staff-auth'
import PageHeader from '@/components/PageHeader'
import MerchantsManager, {
  type MerchantItem,
  type ApplicationItem,
  type ConsentItem,
} from '@/components/MerchantsManager'

export const dynamic = 'force-dynamic'

export default async function MerchantsPage() {
  await requireStaff()
  const supabase = createClient()

  const [
    { data: rawMerchants, error: merchErr },
    { data: rawApps, error: appsErr },
    { data: rawConsents, error: consentsErr },
  ] = await Promise.all([
    supabase
      .from('users')
      .select(
        'id, merchant_code, name, franchise_tier, status, location, created_at'
      )
      .eq('role', 'merchant')
      .order('created_at', { ascending: false }),

    supabase
      .from('merchant_applications')
      .select(
        'id, status, location, merchant_code, applied_at, national_id_display'
      )
      .order('applied_at', { ascending: false }),

    supabase
      .from('user_consents')
      .select('id, user_id, consent_type, version, channel, consented_at, revoked_at')
      .order('consented_at', { ascending: false })
      .limit(50),
  ])

  if (merchErr) console.error('Error fetching merchants:', merchErr)
  if (appsErr) console.error('Error fetching applications:', appsErr)
  if (consentsErr) console.error('Error fetching consents:', consentsErr)

  const merchants: MerchantItem[] = (rawMerchants as MerchantItem[]) ?? []
  const applications: ApplicationItem[] = (rawApps as ApplicationItem[]) ?? []
  const consents: ConsentItem[] = (rawConsents as ConsentItem[]) ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Merchants"
        subtitle="Manage active merchant accounts, review new registration applications, and view consent records"
      />

      <MerchantsManager
        merchants={merchants}
        applications={applications}
        consents={consents}
      />
    </div>
  )
}
