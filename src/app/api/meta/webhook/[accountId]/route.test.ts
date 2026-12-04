import { createHmac } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  read: vi.fn(), assets: vi.fn(), mark: vi.fn(), whatsapp: vi.fn(), social: vi.fn(), socialFor: vi.fn(),
  forms: vi.fn(), capture: vi.fn(), after: vi.fn(),
}))
vi.mock('next/server', () => ({ after: m.after }))
vi.mock('@/lib/meta/integration-store', () => ({
  readMetaIntegration: m.read, readWhatsAppAssets: m.assets, markWebhookReceived: m.mark,
}))
vi.mock('@/lib/whatsapp/webhook-handler', async () => {
  const { scopeWhatsAppDelivery } = await vi.importActual<typeof import('@/lib/whatsapp/webhook-handler')>('@/lib/whatsapp/webhook-handler')
  return { scopeWhatsAppDelivery, receiveWhatsAppDelivery: m.whatsapp }
})
vi.mock('@/lib/social/webhook-handler', () => ({ receiveSocialDelivery: m.social }))
vi.mock('@/lib/social/meta', async () => ({
  ...await vi.importActual<typeof import('@/lib/social/meta')>('@/lib/social/meta'), socialConnectionFor: m.socialFor,
}))
vi.mock('@/lib/meta/integration', () => ({ formConnectionFor: m.forms }))
vi.mock('@/lib/meta/lead-ads', async () => ({
  ...await vi.importActual<typeof import('@/lib/meta/lead-ads')>('@/lib/meta/lead-ads'), captureFormLeads: m.capture,
}))

import { GET, POST } from './route'

const account = '00000000-0000-0000-0000-0000000000a1'
const secret = 'workspace-app-secret'
const context = (accountId = account) => ({ params: Promise.resolve({ accountId }) })
const sign = (body: string, key = secret) => 'sha256=' + createHmac('sha256', key).update(body).digest('hex')
const post = (payload: object, key = secret, accountId = account) => {
  const body = JSON.stringify(payload)
  return POST(new Request(`https://crm.example/api/meta/webhook/${accountId}`, {
    method: 'POST', body, headers: { 'x-hub-signature-256': sign(body, key) },
  }), context(accountId))
}
const messenger = { channel: 'messenger', workspaceId: account, accountId: '555', accountLabel: 'Clinic', accessToken: 't', appSecret: 'env', verifyToken: 'v' }

beforeEach(() => {
  vi.clearAllMocks()
  m.read.mockResolvedValue({ accountId: account, appSecret: secret, verifyToken: 'workspace-verify', liveEnabled: false })
  m.assets.mockResolvedValue({ phoneNumberIds: new Set(['111']), wabaIds: new Set(['999']) })
  m.whatsapp.mockResolvedValue(new Response('EVENT_RECEIVED'))
  m.social.mockResolvedValue(new Response('EVENT_RECEIVED'))
  m.socialFor.mockResolvedValue(null)
  m.forms.mockResolvedValue(null)
  m.capture.mockResolvedValue(true)
  m.mark.mockResolvedValue(undefined)
  m.after.mockImplementation((run: () => unknown) => run())
})

it('answers the verification challenge with this workspace token only', async () => {
  const verify = (token: string, accountId = account) => GET(new Request(
    `https://crm.example/api/meta/webhook/${accountId}?hub.mode=subscribe&hub.challenge=42&hub.verify_token=${token}`), context(accountId))
  expect(await (await verify('workspace-verify')).text()).toBe('42')
  expect((await verify('another-workspace-token')).status).toBe(403)
  expect((await verify('workspace-verify', 'not-a-uuid')).status).toBe(404)
})

it('rejects deliveries not signed with this workspace app secret', async () => {
  expect((await post({ object: 'whatsapp_business_account', entry: [] }, 'another-app-secret')).status).toBe(401)
  m.read.mockResolvedValue(null)
  expect((await post({ object: 'whatsapp_business_account', entry: [] })).status).toBe(404)
  expect(m.whatsapp).not.toHaveBeenCalled()
})

it('only processes WhatsApp numbers and business accounts this workspace owns', async () => {
  const change = (phone: string) => ({ field: 'messages', value: { metadata: { phone_number_id: phone }, messages: [] } })
  const response = await post({
    object: 'whatsapp_business_account',
    entry: [
      { id: '999', changes: [change('111'), change('222')] },
      { id: '888', changes: [{ field: 'message_template_status_update', value: {} }] },
      { id: '999', changes: [{ field: 'message_template_status_update', value: {} }] },
    ],
  })
  expect(response.status).toBe(200)
  expect(m.whatsapp).toHaveBeenCalledWith({ entry: [
    { id: '999', changes: [change('111')] },
    { id: '999', changes: [{ field: 'message_template_status_update', value: {} }] },
  ] })
  expect(m.mark).toHaveBeenCalledWith(account, 'whatsapp')

  m.whatsapp.mockClear()
  await post({ object: 'whatsapp_business_account', entry: [{ id: '888', changes: [change('222')] }] })
  expect(m.whatsapp).not.toHaveBeenCalled()
})

it('handles Messenger messages and Instant Form leads from the same Page delivery', async () => {
  m.socialFor.mockImplementation(async (_id: string, channel: string) => channel === 'messenger' ? messenger : null)
  m.forms.mockResolvedValue({ workspaceId: account, pageId: '555', accessToken: 'page', appSecret: secret })
  const payload = { object: 'page', entry: [{ id: '555', time: 1, changes: [{ field: 'leadgen', value: {
    leadgen_id: '777', page_id: '555', form_id: '1', created_time: 1 } }] }] }
  expect((await post(payload)).status).toBe(200)
  expect(m.social).toHaveBeenCalledWith(payload, 'messenger', messenger)
  expect(m.capture).toHaveBeenCalledTimes(1)
  expect([...m.capture.mock.calls[0][0].keys()]).toEqual(['777'])
  expect(m.mark.mock.calls.map(call => call[1])).toEqual(['social', 'leads'])

  m.capture.mockResolvedValue(false)
  expect((await post(payload)).status).toBe(503)
})

it('routes Instagram deliveries to the workspace Instagram account and ignores unconnected channels', async () => {
  const payload = { object: 'instagram', entry: [] }
  expect((await post(payload)).status).toBe(200)
  expect(m.social).not.toHaveBeenCalled()
  const instagram = { ...messenger, channel: 'instagram', accountId: '17841' }
  m.socialFor.mockResolvedValue(instagram)
  await post(payload)
  expect(m.social).toHaveBeenCalledWith(payload, 'instagram', instagram)
  expect(m.socialFor).toHaveBeenCalledWith(account, 'instagram')
})
