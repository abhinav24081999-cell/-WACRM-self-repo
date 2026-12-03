import { formConnection, formVerificationToken } from '@/lib/meta/lead-ads'
import { receiveFormDelivery, verifyFormCallback } from '@/lib/meta/form-webhook'

// Deployment-wide callback for the workspace named by META_LEAD_WORKSPACE_ID.
// Workspaces that bring their own Meta app use /api/meta/leads/webhook/{workspaceId}.
export const maxDuration = 60

export function GET(request: Request) {
  return verifyFormCallback(request, formVerificationToken())
}

export function POST(request: Request) {
  return receiveFormDelivery(request, formConnection())
}
