import { describe, it, expect, vi, beforeEach } from 'vitest'

type RpcCall = { name: string; args: Record<string, unknown> }

const state: {
  staff: { authUserId: string } | null
  rpcResponses: Array<{ data: unknown; error: unknown }>
  rpcCalls: RpcCall[]
} = { staff: null, rpcResponses: [], rpcCalls: [] }

vi.mock('@/lib/staff-auth', () => ({
  requireStaffForAction: async () => state.staff,
  actionDenied: () => ({
    success: false,
    error: 'Not authorized: an active staff session is required.',
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ name, args })
      return state.rpcResponses.shift() ?? { data: null, error: null }
    },
  }),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { reviewMerchantApplication, updateConfigParameter } from '@/app/dashboard/actions'

beforeEach(() => {
  state.staff = null
  state.rpcResponses = []
  state.rpcCalls = []
})

describe('server actions independently enforce staff authorization', () => {
  it('denies approval for non-staff without calling any RPC', async () => {
    const res = await reviewMerchantApplication(7, 'approve')
    expect(res.success).toBe(false)
    expect(res.error).toContain('Not authorized')
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('denies config updates for non-staff without calling any RPC', async () => {
    const res = await updateConfigParameter('restock_fee_rate', 0.05)
    expect(res.success).toBe(false)
    expect(state.rpcCalls).toHaveLength(0)
  })
})

describe('merchant approval/rejection RPC handling', () => {
  beforeEach(() => {
    state.staff = { authUserId: 'staff-user' }
  })

  it('calls the approval RPC with only the application id and decision', async () => {
    state.rpcResponses = [{ data: { status: 'approved' }, error: null }]
    const res = await reviewMerchantApplication(42, 'approve')
    expect(res.success).toBe(true)
    expect(state.rpcCalls[0].name).toBe('approve_reject_merchant_application')
    expect(state.rpcCalls[0].args).toEqual({ p_application_id: 42, p_decision: 'approve' })
    // No actor UUID is ever supplied by the client.
    expect(Object.keys(state.rpcCalls[0].args).sort()).toEqual(['p_application_id', 'p_decision'])
  })

  it('does not claim an SMS was sent', async () => {
    state.rpcResponses = [{ data: null, error: null }]
    const res = await reviewMerchantApplication(42, 'approve')
    expect(res.success).toBe(true)
    expect(res.message).toMatch(/notification: not sent/i)
  })

  it('handles idempotent replay: the same RPC result succeeds twice', async () => {
    const replay = { data: { status: 'already_completed' }, error: null }
    state.rpcResponses = [replay, replay]
    const first = await reviewMerchantApplication(42, 'approve')
    const second = await reviewMerchantApplication(42, 'approve')
    expect(first.success).toBe(true)
    expect(second.success).toBe(true)
    expect(state.rpcCalls).toHaveLength(2)
  })

  it('surfaces RPC errors for rejection', async () => {
    state.rpcResponses = [{ data: null, error: { message: 'application not found' } }]
    const res = await reviewMerchantApplication(99, 'reject')
    expect(res.success).toBe(false)
    expect(res.error).toBe('application not found')
  })
})

describe('configuration RPC handling', () => {
  beforeEach(() => {
    state.staff = { authUserId: 'staff-user' }
  })

  it('surfaces database validation errors visibly', async () => {
    state.rpcResponses = [{ data: null, error: { message: 'value out of range for restock_fee_rate' } }]
    const res = await updateConfigParameter('restock_fee_rate', 99)
    expect(res.success).toBe(false)
    expect(res.error).toContain('out of range')
  })

  it('calls the audited config RPC without an actor and reports success', async () => {
    state.rpcResponses = [{ data: { status: 'updated' }, error: null }]
    const res = await updateConfigParameter('restock_fee_rate', 0.05)
    expect(res.success).toBe(true)
    expect(state.rpcCalls[0].name).toBe('update_nx_config_audited')
    expect(state.rpcCalls[0].args).toEqual({ p_key: 'restock_fee_rate', p_new_value: 0.05 })
  })
})
