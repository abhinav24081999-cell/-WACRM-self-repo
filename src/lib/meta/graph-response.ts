type GraphErrorDetails = {
  httpStatus: number
  code?: number
  subcode?: number
  traceId?: string
}

export class MetaGraphResponseError extends Error {
  constructor(
    readonly details: GraphErrorDetails,
    readonly malformed = false,
  ) {
    super(malformed ? 'invalid_meta_response' : details.code !== undefined
      ? `meta_error_${details.code}`
      : `meta_http_${details.httpStatus}`)
  }
}

export function isGraphObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Graph messages and paging links may copy credential-bearing request data.
export async function readMetaGraphObject(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(error => {
    if (error instanceof SyntaxError) return null
    throw error
  })
  const envelope = isGraphObject(body) && isGraphObject(body.error) ? body.error : undefined
  if (!response.ok || envelope) {
    const { code, error_subcode, fbtrace_id } = envelope ?? {}
    throw new MetaGraphResponseError({
      httpStatus: response.status,
      code: typeof code === 'number' && Number.isSafeInteger(code) ? code : undefined,
      subcode: typeof error_subcode === 'number' && Number.isSafeInteger(error_subcode) ? error_subcode : undefined,
      traceId: typeof fbtrace_id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(fbtrace_id) ? fbtrace_id : undefined,
    })
  }
  if (!isGraphObject(body)) throw new MetaGraphResponseError({ httpStatus: response.status }, true)
  return body
}
