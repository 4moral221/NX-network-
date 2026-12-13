import { createClient } from '@/lib/supabase/server'
import { requireStaff } from '@/lib/staff-auth'
import PageHeader from '@/components/PageHeader'
import ConfigManager, { type ConfigItem, type AuditLogItem } from '@/components/ConfigManager'

export const dynamic = 'force-dynamic'

export default async function ConfigPage() {
  await requireStaff()
  const supabase = createClient()

  const [
    { data: configs },
    { data: auditLogs },
  ] = await Promise.all([
    supabase
      .from('nx_config')
      .select('key, value, description, category, updated_at, updated_by')
      .order('category', { ascending: true }),

    supabase
      .from('ops_audit_logs')
      .select('id, agent_staff_id, action, target_id, details, created_at')
      .order('created_at', { ascending: false })
      .limit(20),
  ])

  const configList: ConfigItem[] = (configs as ConfigItem[]) ?? []
  const auditList: AuditLogItem[] = (auditLogs as AuditLogItem[]) ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Configuration"
        subtitle="Operational parameters, merchant tier rules, security rate limits, and live governance audit trail"
      />

      <ConfigManager initialConfigs={configList} auditLogs={auditList} />
    </div>
  )
}
