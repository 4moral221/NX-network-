import { requireStaff } from '@/lib/staff-auth'
import Sidebar from '@/components/Sidebar'
import NotificationBell from '@/components/NotificationBell'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // Renders only for a verified, active staff identity.
  const staff = await requireStaff()

  return (
    <div className="min-h-screen bg-cream">
      <Sidebar userEmail={staff.authEmail ?? undefined} />

      {/* Main area offset by sidebar width */}
      <div className="ml-56 min-h-screen flex flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 bg-white/80 backdrop-blur border-b border-border px-6 py-3 flex items-center justify-between">
          <div id="page-title-slot" className="text-sm text-muted font-medium">
            {/* Page titles are rendered inside each page via PageHeader */}
            NX Network Operations
          </div>
          <div className="flex items-center gap-3">
            <NotificationBell />
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-brand opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-brand" />
            </span>
            <span className="text-xs font-medium text-muted">Live</span>
          </div>
        </header>

        {/* Content */}
        <main className="flex-1 px-6 py-6">{children}</main>
      </div>
    </div>
  )
}
