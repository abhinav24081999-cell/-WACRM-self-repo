import { afterEach, expect, it, vi } from 'vitest'
import { metaWebhookTarget } from './webhook-url'

const request = new Request('https://wacrm-abc123-team.vercel.app/api/meta/integration')
afterEach(() => vi.unstubAllEnvs())

it('uses the production domain, then the site URL, then the request, and skips placeholders', () => {
  vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'crm.acme.io')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://app.acme.io/')
  expect(metaWebhookTarget(request, 'a1')).toEqual({ url: 'https://crm.acme.io/api/meta/webhook/a1', source: 'vercel_production' })
  vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', '')
  expect(metaWebhookTarget(request, 'a1')).toEqual({ url: 'https://app.acme.io/api/meta/webhook/a1', source: 'site_url' })
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://crm.example.com')
  expect(metaWebhookTarget(request, 'a1')).toEqual({ url: 'https://wacrm-abc123-team.vercel.app/api/meta/webhook/a1', source: 'request' })
})
