import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/PageHeader'
import ConfigManager, { type ConfigItem } from '@/components/ConfigManager'

export const dynamic = 'force-dynamic'

export default async function ConfigPage() {
  const supabase = createClient()

  const { data: configs } = await supabase
    .from('nx_config')
    .select('key, value, description, category, updated_at, updated_by')
    .order('category', { ascending: true })

  const configList: ConfigItem[] = (configs as ConfigItem[]) ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Configuration"
        subtitle="Operational parameters, merchant tier rules, security rate limits, and alert thresholds"
      />

      <ConfigManager initialConfigs={configList} />
    </div>
  )
}
