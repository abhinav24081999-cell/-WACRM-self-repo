import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ list: vi.fn(), check: vi.fn() }))
vi.mock('@/lib/meta/integration-store', () => ({ listWorkspacesDueForHealthCheck: m.list }))
vi.mock('@/lib/meta/health', () => ({ checkWorkspaceHealth: m.check }))

import { GET } from './route'

const call = (secret?: string) => GET(new Request('https://crm.example/api/meta/health/cron', {
  headers: secret ? { authorization: `Bearer ${secret}` } : {},
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  vi.stubEnv('AUTOMATION_CRON_SECRET', '')
})
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

it('needs the cron secret', async () => {
  expect((await call()).status).toBe(401)
  expect((await call('wrong')).status).toBe(401)
  expect(m.list).not.toHaveBeenCalled()
})

it('checks each workspace in order and keeps going when one fails', async () => {
  m.list.mockResolvedValue(['a', 'b', 'c', 'd'])
  m.check
    .mockResolvedValueOnce({ ok: true, status: 'ok' })
    .mockRejectedValueOnce(new Error('db down'))
    .mockResolvedValueOnce({ ok: true, status: 'warning' })
    .mockResolvedValueOnce({ ok: false, error: 'meta_error_190' })
  expect(await (await call('cron-secret')).json()).toEqual({ checked: 3, ok: 1, warning: 1, error: 1, failed: 1 })
  expect(m.check.mock.calls.map(args => args[0])).toEqual(['a', 'b', 'c', 'd'])
})

it('stops at the deadline so the rest are checked first next time', async () => {
  vi.useFakeTimers()
  m.list.mockResolvedValue(['a', 'b'])
  m.check.mockImplementation(async () => { vi.advanceTimersByTime(41_000); return { ok: true, status: 'ok' } })
  expect(await (await call('cron-secret')).json()).toMatchObject({ checked: 1 })
  expect(m.check).toHaveBeenCalledTimes(1)
})
