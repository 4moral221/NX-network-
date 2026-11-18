import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/PageHeader'

export const dynamic = 'force-dynamic'

interface ConfigItem {
  key: string
  value: unknown
  description: string | null
  category: string | null
  updated_at: string | null
  updated_by: string | null
}

export default async function ConfigPage() {
  const supabase = createClient()

  const { data: configs } = await supabase
    .from('nx_config')
    .select('key, value, description, category, updated_at, updated_by')
    .order('category', { ascending: true })

  const configList: ConfigItem[] = (configs as ConfigItem[]) ?? []

  // Group by category
  const grouped: Record<string, ConfigItem[]> = {}
  for (const item of configList) {
    const cat = item.category || 'General'
    if (!grouped[cat]) grouped[cat] = []
    grouped[cat].push(item)
  }

  return (
    <div>
      <PageHeader
        title="System Configuration"
        description="Global parameters, business rules, and operating thresholds for NX Network"
      />

      <div className="space-y-6">
        {Object.keys(grouped).length === 0 ? (
          <div className="bg-white rounded-lg border border-border p-8 text-center text-muted">
            No system configurations found in database.
          </div>
        ) : (
          Object.entries(grouped).map(([category, items]) => (
            <div
              key={category}
              className="bg-white rounded-xl border border-border shadow-sm overflow-hidden"
            >
              <div className="bg-gray-50/80 px-6 py-3.5 border-b border-border flex items-center justify-between">
                <h3 className="font-semibold text-sm text-ink tracking-tight uppercase">
                  {category}
                </h3>
                <span className="text-xs text-muted font-mono">
                  {items.length} {items.length === 1 ? 'parameter' : 'parameters'}
                </span>
              </div>

              <div className="divide-y divide-border">
                {items.map((item) => (
                  <div
                    key={item.key}
                    className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-gray-50/50 transition-colors"
                  >
                    <div className="space-y-1 max-w-xl">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-ink">
                          {item.key}
                        </span>
                      </div>
                      {item.description && (
                        <p className="text-xs text-muted leading-relaxed">
                          {item.description}
                        </p>
                      )}
                      {item.updated_at && (
                        <p className="text-[11px] text-muted/70">
                          Updated: {new Date(item.updated_at).toLocaleString('en-KE')}
                          {item.updated_by ? ` by ${item.updated_by}` : ''}
                        </p>
                      )}
                    </div>

                    <div className="shrink-0">
                      <div className="bg-cream border border-border rounded-lg px-3.5 py-2 font-mono text-xs text-ink max-w-xs overflow-x-auto whitespace-pre-wrap">
                        {typeof item.value === 'object'
                          ? JSON.stringify(item.value, null, 2)
                          : String(item.value)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
