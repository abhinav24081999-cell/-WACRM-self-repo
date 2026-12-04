import { afterEach, expect, it, vi } from 'vitest'

const { read } = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('./integration-store', () => ({ readMetaIntegration: read, readWhatsAppToken: vi.fn() }))

import { metaAppIdFor } from './integration'

const workspace = '00000000-0000-0000-0000-0000000000a1'
afterEach(() => vi.unstubAllEnvs())

it("prefers the workspace's own Meta App ID over the deployment's", async () => {
  vi.stubEnv('META_APP_ID', ' 999 ')
  read.mockResolvedValue({ accountId: workspace, appId: '123', liveEnabled: false, health: { tokenScopes: [] } })
  expect(await metaAppIdFor(workspace)).toBe('123')
  read.mockResolvedValue(null)
  expect(await metaAppIdFor(workspace)).toBe('999')
  vi.stubEnv('META_APP_ID', '')
  expect(await metaAppIdFor(workspace)).toBeUndefined()
})
