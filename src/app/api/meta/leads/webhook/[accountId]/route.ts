import { formConnectionFor, formVerifyTokenFor } from '@/lib/meta/integration'
import { receiveFormDelivery, verifyFormCallback } from '@/lib/meta/form-webhook'

// Callback for a workspace's own Meta app. The app secret and verify token come from
// Settings → Meta, so each client's deliveries are checked against that client's app.
export const maxDuration = 60
type Context = { params: Promise<{ accountId: string }> }
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

export async function GET(request: Request, { params }: Context) {
  const { accountId } = await params
  if (!uuid.test(accountId)) return new Response(null, { status: 404 })
  return verifyFormCallback(request, await formVerifyTokenFor(accountId))
}

export async function POST(request: Request, { params }: Context) {
  const { accountId } = await params
  if (!uuid.test(accountId)) return new Response(null, { status: 404 })
  let connection
  try {
    connection = await formConnectionFor(accountId)
  } catch {
    return new Response(null, { status: 503 })
  }
  return receiveFormDelivery(request, connection)
}
