import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { social, app } = vi.hoisted(() => ({ social: vi.fn(), app: vi.fn() }))
vi.mock('@/lib/meta/integration-store', () => ({ readSocialConnection: social, readMetaIntegration: app }))

import { socialConnectionFor } from './meta'

const workspace = '00000000-0000-0000-0000-0000000000a1'
const other = '00000000-0000-0000-0000-0000000000b2'

beforeEach(() => {
  vi.clearAllMocks()
  social.mockResolvedValue(null)
  app.mockResolvedValue({ accountId: workspace, appSecret: 'workspace-secret', verifyToken: 'workspace-verify', liveEnabled: false })
})
afterEach(() => vi.unstubAllEnvs())

it('uses the Page or Instagram account the workspace connected with its own app', async () => {
  social.mockResolvedValue({ channel: 'instagram', externalId: '1784', pageId: '42', label: '@clinic', accessToken: 'page-token' })
  expect(await socialConnectionFor(workspace, 'instagram')).toEqual({
    channel: 'instagram', workspaceId: workspace, accountId: '1784', accountLabel: '@clinic',
    accessToken: 'page-token', appSecret: 'workspace-secret', verifyToken: 'workspace-verify',
  })
  expect(social).toHaveBeenCalledWith(workspace, 'instagram')
})

it('falls back to the deployment connection only for the workspace it names', async () => {
  for (const [key, value] of Object.entries({
    WORKSPACE_ID: workspace, ACCOUNT_ID: '555', ACCOUNT_LABEL: 'Env Page', ACCESS_TOKEN: 't', APP_SECRET: 's', VERIFY_TOKEN: 'v',
  })) vi.stubEnv(`SOCIAL_MESSENGER_${key}`, value)
  expect((await socialConnectionFor(workspace, 'messenger'))?.accountId).toBe('555')
  expect(await socialConnectionFor(other, 'messenger')).toBeNull()
})
