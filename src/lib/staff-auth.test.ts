import { describe, it, expect, vi, beforeEach } from 'vitest'

type RpcCall = { name: string; args: unknown }

const state: {
  user: { id: string; email: string } | null
  accessToken: string | undefined
  rpcResponses: Array<{ data: unknown; error: unknown }>
  rpcCalls: RpcCall[]
} = { user: null, accessToken: undefined, rpcResponses: [], rpcCalls: [] }

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
      getSession: async () => ({
        data: { session: state.accessToken ? { access_token: state.accessToken } : null },
      }),
    },
    rpc: async (name: string, args: unknown) => {
      state.rpcCalls.push({ name, args })
      return state.rpcResponses.shift() ?? { data: null, error: null }
    },
  }),
}))

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`)
  }),
}))

import { getStaffIdentity, requireStaff, requireStaffForAction } from '@/lib/staff-auth'

const STAFF_USER = { id: '11111111-2222-3333-4444-555555555555', email: 'staff@example.com' }

function jwtWithSession(sessionId: string): string {
  const enc = (o: object) =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${enc({ alg: 'HS256' })}.${enc({ session_id: sessionId, sub: STAFF_USER.id })}.sig`
}

beforeEach(() => {
  state.user = null
  state.accessToken = undefined
  state.rpcResponses = []
  state.rpcCalls = []
})

describe('staff authorization boundary', () => {
  it('denies unauthenticated callers (no Auth session)', async () => {
    expect(await getStaffIdentity()).toBeNull()
    expect(await requireStaffForAction()).toBeNull()
  })

  it('redirects unauthenticated page renders to /login', async () => {
    await expect(requireStaff()).rejects.toThrow('REDIRECT:/login')
  })

  it('denies authenticated non-staff (session valid, staff record absent)', async () => {
    state.user = STAFF_USER
    state.accessToken = jwtWithSession('session-1')
    state.rpcResponses = [{ data: { ok: true, staff: null, partners: [] }, error: null }]
    expect(await getStaffIdentity()).toBeNull()
  })

  it('denies when the RPC reports ok:false', async () => {
    state.user = STAFF_USER
    state.accessToken = jwtWithSession('session-1')
    state.rpcResponses = [
      { data: { ok: false, reason: 'caller_identity_mismatch' }, error: null },
    ]
    expect(await getStaffIdentity()).toBeNull()
  })

  it('denies when the identity RPC errors', async () => {
    state.user = STAFF_USER
    state.accessToken = jwtWithSession('session-1')
    state.rpcResponses = [{ data: null, error: { message: 'permission denied' } }]
    expect(await getStaffIdentity()).toBeNull()
  })

  it('accepts an active staff caller and passes user+session ids to the RPC', async () => {
    state.user = STAFF_USER
    state.accessToken = jwtWithSession('session-1')
    state.rpcResponses = [
      {
        data: {
          ok: true,
          user_id: STAFF_USER.id,
          session_id: 'session-1',
          aal: 'aal1',
          staff: { staff_id: 'staff-uuid', role: 'super_admin' },
          partners: [],
        },
        error: null,
      },
    ]
    const identity = await getStaffIdentity()
    expect(identity?.authUserId).toBe(STAFF_USER.id)
    expect(identity?.staffId).toBe('staff-uuid')
    expect(identity?.staffRole).toBe('super_admin')
    expect(state.rpcCalls[0].name).toBe('nx_verify_identity_session')
    expect(state.rpcCalls[0].args).toEqual({
      p_user_id: STAFF_USER.id,
      p_session_id: 'session-1',
    })
  })

  it('rejects a payload that is not the documented contract shape', async () => {
    state.user = STAFF_USER
    state.accessToken = jwtWithSession('session-1')
    state.rpcResponses = [{ data: true, error: null }]
    expect(await getStaffIdentity()).toBeNull()
  })
})
