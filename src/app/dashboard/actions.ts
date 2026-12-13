'use server'

import {
  requireStaffForAction,
  actionDenied,
  featureUnavailable,
} from '@/lib/staff-auth'
/**
 * Batch 3 note: this dashboard performs NO direct writes to financial or
 * administrative tables. Merchant approval used to update
 * merchant_applications + users + ops_audit_logs as three uncoordinated
 * writes; config edits updated nx_config and wrote the audit row separately.
 * Both are disabled here until atomic, audited RPCs exist.
 */

export async function approveMerchantApplication(
  _applicationId: number,
  _phone: string,
  _businessName: string
) {
  const staff = await requireStaffForAction()
  if (!staff) return actionDenied()

  // Merchant approval mutates applications, identity and the ledger-adjacent
  // pool. It must be a single audited RPC; the previous multi-write path also
  // targeted dropped columns (users.phone, business_name, agent_email).
  return featureUnavailable('merchant approval')
}

export async function rejectMerchantApplication(
  _applicationId: number,
  _phone: string,
  _reason?: string
) {
  const staff = await requireStaffForAction()
  if (!staff) return actionDenied()

  return featureUnavailable('merchant application rejection')
}

export async function updateConfigParameter(
  _key: string,
  _newValue: unknown,
  _oldValue: unknown
) {
  const staff = await requireStaffForAction()
  if (!staff) return actionDenied()

  // nx_config holds financial rates and security limits. Updating it and
  // writing its audit record separately is not atomic; no audited config RPC
  // exists yet, so edits are unavailable.
  return featureUnavailable('configuration changes')
}
