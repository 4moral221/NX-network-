'use server'

import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'

export async function approveMerchantApplication(
  applicationId: number,
  phone: string,
  businessName: string
) {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const operatorEmail = user?.email || 'admin@nxnetwork.co'

  // Generate unique merchant code e.g. M + last 6 digits of phone
  const cleanPhone = phone.replace(/\D/g, '')
  const suffix = cleanPhone.slice(-6) || Math.floor(100000 + Math.random() * 900000).toString()
  const merchantCode = `M${suffix}`

  // 1. Update merchant application
  const { error: appErr } = await supabase
    .from('merchant_applications')
    .update({
      status: 'approved',
      approved_at: new Date().toISOString(),
      reviewed_at: new Date().toISOString(),
      reviewed_by: operatorEmail,
      merchant_code: merchantCode,
    })
    .eq('id', applicationId)

  if (appErr) {
    return { success: false, error: appErr.message }
  }

  // 2. Update or insert into public.users
  const { data: existingUser } = await supabase
    .from('users')
    .select('id, phone')
    .eq('phone', phone)
    .maybeSingle()

  if (existingUser) {
    await supabase
      .from('users')
      .update({
        role: 'merchant',
        merchant_code: merchantCode,
        status: 'active',
        name: businessName || 'Merchant',
        franchise_tier: 'BASIC',
      })
      .eq('id', existingUser.id)
  } else {
    await supabase.from('users').insert({
      phone,
      name: businessName || 'Merchant',
      role: 'merchant',
      merchant_code: merchantCode,
      status: 'active',
      franchise_tier: 'BASIC',
    })
  }

  // 3. Log to ops_audit_logs
  await supabase.from('ops_audit_logs').insert({
    agent_email: operatorEmail,
    action: 'APPROVE_MERCHANT_APPLICATION',
    target_id: String(applicationId),
    details: {
      phone,
      business_name: businessName,
      merchant_code: merchantCode,
      timestamp: new Date().toISOString(),
    },
  })

  revalidatePath('/dashboard/merchants')
  return { success: true, merchantCode }
}

export async function rejectMerchantApplication(
  applicationId: number,
  phone: string,
  reason?: string
) {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const operatorEmail = user?.email || 'admin@nxnetwork.co'

  const { error: appErr } = await supabase
    .from('merchant_applications')
    .update({
      status: 'rejected',
      reviewed_at: new Date().toISOString(),
      reviewed_by: operatorEmail,
    })
    .eq('id', applicationId)

  if (appErr) {
    return { success: false, error: appErr.message }
  }

  // Log to ops_audit_logs
  await supabase.from('ops_audit_logs').insert({
    agent_email: operatorEmail,
    action: 'REJECT_MERCHANT_APPLICATION',
    target_id: String(applicationId),
    details: {
      phone,
      reason: reason || 'Not specified',
      timestamp: new Date().toISOString(),
    },
  })

  revalidatePath('/dashboard/merchants')
  return { success: true }
}

export async function updateConfigParameter(
  key: string,
  newValue: unknown,
  oldValue: unknown
) {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const operatorEmail = user?.email || 'admin@nxnetwork.co'

  // 1. Update public.nx_config
  const { error: updateErr } = await supabase
    .from('nx_config')
    .update({
      value: newValue,
      updated_at: new Date().toISOString(),
      updated_by: operatorEmail,
    })
    .eq('key', key)

  if (updateErr) {
    return { success: false, error: updateErr.message }
  }

  // 2. Insert into ops_audit_logs
  await supabase.from('ops_audit_logs').insert({
    agent_email: operatorEmail,
    action: 'UPDATE_CONFIG',
    target_id: key,
    details: {
      old_value: oldValue,
      new_value: newValue,
      updated_at: new Date().toISOString(),
    },
  })

  revalidatePath('/dashboard/config')
  return { success: true }
}
