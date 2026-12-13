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

/** Reads the `session_id` claim from a Supabase Auth access token. */
function sessionIdFromAccessToken(accessToken: string | undefined): string | null {
  if (!accessToken) return null
  try {
    const part = accessToken.split('.')[1]
    if (!part) return null
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(normalized)) as Record<string, unknown>
    return typeof payload.session_id === 'string' ? payload.session_id : null
  } catch {
    return null
  }
}

/**
 * Resolve the staff identity behind the current SSR cookie session.
 *
 * Two independent checks, both required:
 *  1. auth.getUser() verifies the Supabase Auth session cryptographically.
 *  2. nx_verify_identity_session confirms the supplied user and session IDs
 *     match the caller's JWT and that the caller is active staff.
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
  const { data: sessionData } = await supabase.auth.getSession()
  const sessionId = sessionIdFromAccessToken(sessionData.session?.access_token)

  if (!sessionId) return null

  // The RPC binds the supplied ids to the caller's signed JWT and returns
  // { ok, user_id, session_id, aal, staff: { staff_id, role } | null, partners }.
  const { data: identityResult, error: identityError } = await supabase.rpc(
    'nx_verify_identity_session',
    {
      p_user_id: user.id,
      p_session_id: sessionId,
    }
  )

  if (identityError || !identityResult) return null

  const record = identityResult as Record<string, unknown>
  if (record.ok !== true) return null

  const staff = (record.staff ?? null) as {
    staff_id?: unknown
    role?: unknown
  } | null

  // The dashboard is staff-only: a valid non-staff session is denied.
  const staffId = typeof staff?.staff_id === 'string' ? staff.staff_id : null
  if (!staffId) return null

  const staffRole = typeof staff?.role === 'string' ? staff.role : null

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
