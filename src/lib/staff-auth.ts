import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

/**
 * Staff identity resolved from a verified Supabase Auth session.
 * `staffId` is the nx_staff UUID (actor reference, e.g. ops_audit_logs.agent_staff_id).
 */
export interface StaffIdentity {
  authUserId: string
  authEmail: string | null
  staffId: string | null
  staffRole: string | null
}

/**
 * Resolve the staff identity behind the current SSR cookie session.
 *
 * Two independent checks, both required:
 *  1. auth.getUser() verifies the Supabase Auth session cryptographically.
 *  2. nx_verify_identity_session validates the session against the live
 *     staff registry (nx_staff: staff UUID, auth UUID, active status, role).
 *
 * User-editable metadata (raw_app_meta_data / raw_user_meta_data) is never
 * consulted for roles. Returns null when either check fails.
 */
export async function getStaffIdentity(): Promise<StaffIdentity | null> {
  const supabase = createClient()

  // 1. Verify the actual Auth session.
  const { data: authData, error: authError } = await supabase.auth.getUser()
  if (authError || !authData?.user) return null
  const user = authData.user

  // 2. Validate the session against the staff registry.
  const { data: identityResult, error: identityError } = await supabase.rpc(
    'nx_verify_identity_session'
  )
  if (identityError || !identityResult) return null

  // Defensive parsing: the RPC may return a boolean, or an identity record.
  let staffId: string | null = null
  let staffRole: string | null = null

  if (typeof identityResult === 'object' && identityResult !== null) {
    const record = identityResult as Record<string, unknown>
    staffId =
      (typeof record.staff_id === 'string' && record.staff_id) ||
      (typeof record.id === 'string' && record.id) ||
      null
    staffRole = typeof record.role === 'string' ? record.role : null
    // A record that carries no identity and no positive signal is a rejection.
    if (!staffId && record.is_staff !== true && record.valid !== true) return null
  } else if (identityResult !== true) {
    // Non-boolean scalar (e.g. empty string) is not a valid identity.
    return null
  }

  return {
    authUserId: user.id,
    authEmail: user.email ?? null,
    staffId,
    staffRole,
  }
}

/**
 * Page boundary: resolve staff identity or redirect to login.
 */
export async function requireStaff(): Promise<StaffIdentity> {
  const identity = await getStaffIdentity()
  if (!identity) redirect('/login')
  return identity
}

/**
 * Server-action boundary: resolve staff identity or return null so the action
 * can reject without rendering. Every server action must call this itself;
 * layout-level enforcement is not trusted for mutations.
 */
export async function requireStaffForAction(): Promise<StaffIdentity | null> {
  return getStaffIdentity()
}

export function actionDenied() {
  return {
    success: false as const,
    error: 'Not authorized: an active staff session is required.',
  }
}

export function featureUnavailable(what: string) {
  return {
    success: false as const,
    error: `Unavailable: ${what} requires an atomic, audited database RPC that has not been provisioned yet.`,
  }
}
