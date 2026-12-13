'use server'

import { createClient } from '@/lib/supabase/server'
import { requireStaffForAction, actionDenied } from '@/lib/staff-auth'
import { revalidatePath } from 'next/cache'

type ActionResult = { success: boolean; error?: string; message?: string }

/** Extracts a human-readable status from an RPC payload without inventing fields. */
function rpcMessage(data: unknown): string | undefined {
  if (typeof data === 'string') return data
  if (typeof data === 'object' && data !== null) {
    const record = data as Record<string, unknown>
    for (const key of ['status', 'message', 'result']) {
      if (typeof record[key] === 'string') return record[key] as string
    }
  }
  return undefined
}

/**
 * Merchant approval/rejection.
 *
 * The RPC approve_reject_merchant_application({ p_application_id, p_decision })
 * performs identity creation, application status change and the audit insert
 * atomically, derives the actor from the authenticated session, and is
 * idempotent for completed applications. It does NOT send the merchant an SMS -
 * approval status and notification delivery are separate concerns.
 */
export async function reviewMerchantApplication(
  applicationId: number,
  decision: 'approve' | 'reject'
): Promise<ActionResult> {
  const staff = await requireStaffForAction()
  if (!staff) return actionDenied()

  const supabase = createClient()
  const { data, error } = await supabase.rpc('approve_reject_merchant_application', {
    p_application_id: applicationId,
    p_decision: decision,
  })

  if (error) {
    return { success: false, error: error.message }
  }

  revalidatePath('/dashboard/merchants')
  const status = rpcMessage(data)
  return {
    success: true,
    message: status
      ? `Application ${decision}d: ${status}. Merchant notification: not sent by this action.`
      : `Application ${decision}d. Merchant notification: not sent by this action.`,
  }
}

/**
 * Configuration update.
 *
 * update_nx_config_audited({ p_key, p_new_value }) validates the key and value
 * in the database, then updates nx_config and writes the audit record in the
 * same transaction. The actor is derived from the session - never passed.
 */
export async function updateConfigParameter(
  key: string,
  newValue: unknown
): Promise<ActionResult> {
  const staff = await requireStaffForAction()
  if (!staff) return actionDenied()

  const supabase = createClient()
  const { data, error } = await supabase.rpc('update_nx_config_audited', {
    p_key: key,
    p_new_value: newValue,
  })

  if (error) {
    return { success: false, error: error.message }
  }

  revalidatePath('/dashboard/config')
  return { success: true, message: rpcMessage(data) ?? `Updated ${key}.` }
}
