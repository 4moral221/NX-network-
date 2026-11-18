interface StatCardProps {
  title: string
  value: string | number
  subtitle?: string
  trend?: 'up' | 'down' | null
  trendValue?: string
}

export default function StatCard({
  title,
  value,
  subtitle,
  trend,
  trendValue,
}: StatCardProps) {
  return (
    <div className="bg-white rounded-lg border border-border shadow-sm p-6 border-l-4 border-l-brand">
      <p className="text-xs font-medium text-muted uppercase tracking-wide mb-2">
        {title}
      </p>
      <p
        className="text-2xl font-bold text-ink"
        style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
      >
        {value}
      </p>
      {(subtitle || trend) && (
        <div className="mt-2 flex items-center gap-2">
          {trend && trendValue && (
            <span
              className={`flex items-center gap-0.5 text-xs font-medium ${
                trend === 'up' ? 'text-brand' : 'text-muted'
              }`}
            >
              {trend === 'up' ? (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <path d="M5 8V2M2 5l3-3 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <path d="M5 2v6M2 5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              {trendValue}
            </span>
          )}
          {subtitle && (
            <span className="text-xs text-muted">{subtitle}</span>
          )}
        </div>
      )}
    </div>
  )
}
