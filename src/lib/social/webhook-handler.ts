import { after } from 'next/server'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { adsTokenForAccount, leadCaptureEnabled } from '@/lib/meta/integration'
import type { SocialChannel } from './channels'
import { canReplyAt, fetchContactName, readAdReferrals, readMessages, socialLeadArgs, type SocialConnection } from './meta'

/**
 * Stores the messages and ad referrals of a verified Instagram or Messenger delivery for one connected
 * account. Messages to any other account are ignored. A 500 makes Meta retry.
 */
export async function receiveSocialDelivery(payload: unknown, channel: SocialChannel, connection: SocialConnection): Promise<Response> {
  try {
    const db = supabaseAdmin()
    const inboundForAi: Parameters<typeof dispatchInboundToAiReply>[0][] = []
    for (const message of readMessages(payload as Parameters<typeof readMessages>[0], channel, connection.accountId)) {
      let contactName: string | null = null
      const lookupThread = () => db.from('conversations').select('id, contact_id, user_id')
        .eq('account_id', connection.workspaceId)
        .eq('channel', channel)
        .eq('channel_account_id', connection.accountId)
        .eq('channel_sender_id', message.senderId)
        .maybeSingle()
      let thread = null
      if (!message.outgoing) {
        const { data, error } = await lookupThread()
        if (error) throw error
        thread = data
        if (!data) {
          contactName = await fetchContactName(channel, connection.accessToken, message.senderId, message.messageId)
        }
      }

      const { error } = await db.rpc('record_social_message', {
        p_account_id: connection.workspaceId,
        p_channel: channel,
        p_channel_account_id: connection.accountId,
        p_channel_account_label: connection.accountLabel,
        p_sender_id: message.senderId,
        p_message_id: message.messageId,
        p_text: message.text,
        p_sent_at: message.sentAt,
        p_outgoing: message.outgoing,
        p_agent_id: null,
        p_contact_name: contactName,
      })
      if (error) throw error

      if (!message.outgoing && canReplyAt(message.sentAt) && message.text.trim() &&
          message.text !== '[Attachment]' && message.text !== '[Unsupported message]') {
        if (!thread) {
          const result = await lookupThread()
          if (result.error) throw result.error
          thread = result.data
        }
        if (thread) inboundForAi.push({
          accountId: connection.workspaceId,
          conversationId: thread.id,
          contactId: thread.contact_id,
          configOwnerUserId: thread.user_id,
          inboundMessageId: `${channel}:${message.messageId}`,
          channel,
        })
      }
    }
    const referrals = readAdReferrals(payload as Parameters<typeof readAdReferrals>[0], channel, connection.accountId)
    if (referrals.size && await leadCaptureEnabled(connection.workspaceId)) {
      const adsToken = await adsTokenForAccount(connection.workspaceId)
      for (const referral of referrals.values()) {
        const args = await socialLeadArgs(referral, channel, connection, adsToken)
        const { error } = await db.rpc('record_meta_social_lead', args)
        if (error) throw error
      }
    }
    if (inboundForAi.length) after(async () => {
      await Promise.all(inboundForAi.map((inbound) => dispatchInboundToAiReply(inbound)))
    })
  } catch (error) {
    console.error('[social] Unable to persist webhook delivery', {
      channel,
      code: error && typeof error === 'object' && 'code' in error ? error.code : undefined,
    })
    return new Response(null, { status: 500 })
  }

  return new Response('EVENT_RECEIVED')
}
