interface PageHeaderProps {
  title: string
  subtitle?: string
}

export default function PageHeader({ title, subtitle }: PageHeaderProps) {
  return (
    <div className="mb-6">
      <h1
        className="text-3xl font-bold text-ink leading-tight"
        style={{ fontFamily: 'var(--font-instrument-serif), Georgia, serif' }}
      >
        {title}
      </h1>
      {subtitle && (
        <p className="text-muted text-sm mt-1">{subtitle}</p>
      )}
    </div>
  )
}
