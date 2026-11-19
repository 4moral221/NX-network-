type BadgeStatus =
  | 'active'
  | 'pending'
  | 'confirmed'
  | 'error'
  | 'inactive'
  | 'manual_review'
  | string

interface BadgeProps {
  status: BadgeStatus
}

const styleMap: Record<string, string> = {
  active: 'bg-brand text-ink',
  pending: 'bg-amber-100 text-amber-800',
  confirmed: 'bg-ink text-white',
  error: 'bg-red-100 text-red-800',
  manual_review: 'bg-red-100 text-red-800',
  inactive: 'bg-gray-100 text-gray-600',
  quoted: 'bg-blue-100 text-blue-800',
  accepted: 'bg-emerald-100 text-emerald-800',
  fulfilled: 'bg-ink text-white',
  cancelled: 'bg-gray-100 text-gray-500',
  delivered: 'bg-emerald-100 text-emerald-800',
  open: 'bg-blue-100 text-blue-800',
}

const labelMap: Record<string, string> = {
  active: 'Active',
  pending: 'Pending',
  confirmed: 'Confirmed',
  error: 'Error',
  manual_review: 'Manual Review',
  inactive: 'Inactive',
  quoted: 'Quoted',
  accepted: 'Accepted',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
  delivered: 'Delivered',
  open: 'Open',
}

export default function Badge({ status }: BadgeProps) {
  const styles = styleMap[status] ?? 'bg-gray-100 text-gray-600'
  const label = labelMap[status] ?? status.replace(/_/g, ' ')

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium capitalize ${styles}`}
    >
      {label}
    </span>
  )
}
