import { afterEach, expect, it, vi } from 'vitest'
import { metaWebhookUrl } from './webhook-url'

const request = new Request('https://wacrm-abc123-team.vercel.app/api/meta/integration')
afterEach(() => vi.unstubAllEnvs())

it('uses the stable production address, not the deployment the admin happened to open', () => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', '')
  vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'crm.example.com')
  expect(metaWebhookUrl(request, 'a1')).toBe('https://crm.example.com/api/meta/webhook/a1')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://app.example.com/')
  expect(metaWebhookUrl(request, 'a1')).toBe('https://app.example.com/api/meta/webhook/a1')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', '')
  vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', '')
  expect(metaWebhookUrl(request, 'a1')).toBe('https://wacrm-abc123-team.vercel.app/api/meta/webhook/a1')
})
