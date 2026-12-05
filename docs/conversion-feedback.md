# Conversion feedback

Phase 4 uses the lead records and status history from Phases 1–3. Apply the
conversion feedback migration after those migrations. Use a separate Supabase
database for preview tests. The migration creates
workspace rules and a delivery queue. Saving a CRM milestone and creating its
automatic event happen in the same database transaction.

Nothing needs to be done per lead. As soon as a channel's dataset is connected,
WACRM adds automatic rules for it, and every lead marked **Qualified** or
**Converted**, by an agent, an automation or the AI, is sent to Meta as a
live event within seconds.

**Settings → Conversion feedback** (workspace admins) shows:
- one line per channel (Lead forms, WhatsApp, Instagram, Messenger, and Google
  when configured): *Ready*, *Test code saved*, *Paused* or *Needs setup*,
  with a button to the Meta connection page where it is set up. *Ready* only
  means the setup is complete; the line also shows when Meta last accepted an
  event from that channel, which is the proof that delivery works;
- the single **Send to Meta** switch. It is on by default; turning it off
  pauses delivery, and waiting events go out when it is turned back on;
- recent events, with **Retry** on a failed one. Retry says *Sent again* only
  when the immediate run succeeded, otherwise *Queued again* for the next run;
- **Advanced**, folded away: event names and delivery mode (automatic, manual
  or off) per channel and stage, and the Instant Form lead import. Manual
  rules are queued from a lead's detail view once it has reached that stage.

Keys, tokens, datasets and Test Events codes are entered only on
**Settings → Meta connection**.

CRM diagnostics show whether the dataset ID and Events Manager token are saved. Dataset metadata reads require different access from event submission. Check the latest test or live acceptance in Conversion Feedback to see when Meta last received an event.

### Test Events codes are optional

Events are live by default. A Test Events code saved for a channel (under
**Testing and extras** on the Meta connection page) adds `test_event_code`, so
the events also show in Events Manager → Test Events and are recorded as
*Tested*. They are **not** isolated: Meta still receives them in that dataset
and can use them for ads targeting and measurement. Use a code only with a
separate test dataset, never on the dataset your campaigns use. The Meta
connection checklist warns while a code is saved. Vercel preview deployments
never send live events.

The workspace's **Send to Meta** switch always decides, including for the
workspace named by `CONVERSION_FEEDBACK_WORKSPACE_ID`; the environment flag only
applies when that workspace has not saved its own Meta app.

### Delivery timing

- Saving a lead as Qualified or Converted calls
  `POST /api/conversion-feedback/dispatch`, which sends the workspace's waiting
  events and answers when Meta has replied, so the lead's label updates.
- An AI assessment that marks a lead sends its events right after it is saved.
- Refreshing inbox labels sends any events still waiting.
- The scheduled `GET /api/conversion-feedback/cron` retries and catches up:
  every 5 minutes through `.github/workflows/cron-ping.yml` when it is
  configured, and once a day from `vercel.json`.

Immediate runs share a per-workspace budget (`RATE_LIMITS.capiDispatch`); the
scheduled run picks up anything it defers. Suspended or expired workspaces, and
those without the Conversions API feature, send nothing.

Instant Forms can share **New Lead**, **Interested**, **Qualified**, **In Process**,
**Converted**, **Junk** and **Not Interested**. The first event is queued for
eligible submissions using their original Meta lead ID and submission time.
Qualified and Converted are the recommended optimization signals. Operational
statuses (**Busy**, **No Response** and **Follow-up**) have independent history
and never queue events. A direct move to Converted records the actual
transition without creating a Qualified transition.


| Source | Milestones | Destination |
| --- | --- | --- |
| Meta Instant Forms | Configured lifecycle stages | Meta CRM dataset with the event names mapped to the advertiser's funnel |
| WhatsApp (Click-to-WhatsApp), Instagram Direct, Messenger | Qualified, Converted | Channel-specific Meta dataset using `QualifiedLead` and, for Converted, `Purchase` with the lead's deal value |
| Google Lead Forms and Google-attributed website forms | Qualified, Converted | Google Ads conversion action IDs through Data Manager |

Use distinct Google conversion action IDs for distinct milestones. Only use a
Meta event in accordance with its actual business meaning. Negative outcomes
stay in WACRM.

Only leads that came from Meta are reported to Meta. A Meta event needs the
Meta lead ID (Instant Form lead ID, or the ad click of a Click-to-WhatsApp,
Instagram or Messenger chat), which only Meta's webhook can set. Google and
website leads, manual leads, organic chats, and leads whose source an agent
changed to a Meta source never produce a Meta event. Google leads go to Google
only.

Meta accepts a converted chat only as a `Purchase`, which needs an amount and a
currency. Enter the **Deal value** (and optionally the **Currency**; the
workspace default is used otherwise) on the lead. A chat lead can't be marked
Converted in the lead editor without it. If a lead is converted without a value,
for example by an automation, its Purchase event is skipped, and the label shows
*Converted: Skipped · Deal value missing*. Saving the value sends it. The amount
is fixed when the event is queued, and a Purchase already sent is never sent
again, because Meta does not deduplicate messaging events.

## Each workspace's own Meta app

Each client connects their own Meta app in **Settings → Meta connection**. Secrets are encrypted with `ENCRYPTION_KEY` and never shown
again after saving.

1. Save the app ID and app secret (Meta for Developers → App settings →
   Basic) and use **Check connection** to confirm them. One Meta app serves
   one workspace; WACRM refuses an app ID another workspace already uses.
   Then save the Facebook Page ID and Page access token. WACRM shows one
   callback URL (`/api/meta/webhook/<workspace id>`) and a verify token. Use
   them for every product of the Meta app:
   - WhatsApp (`whatsapp_business_account`): `messages`
   - Page: `messages`, `messaging_postbacks`, `messaging_referrals`, `leadgen`
   - Instagram: `messages`, `messaging_referral`

   Each delivery is checked against this workspace's app secret, and only
   this workspace's own WhatsApp numbers, Page and Instagram account are
   processed. The older `/api/meta/leads/webhook/<workspace id>` URL keeps
   working for lead forms.
2. Click **Subscribe Page to leads**. For Instagram and Messenger, click
   **Connect Instagram & Messenger** instead: WACRM uses the saved Page token
   to connect the Page (Messenger) and the Instagram professional account
   linked to it, and subscribes the Page to `messages`,
   `messaging_postbacks`, `messaging_referrals` and `leadgen`. The token needs
   `pages_messaging`, `pages_manage_metadata`, `instagram_basic` and
   `instagram_manage_messages`, and "Allow access to messages" must be on in
   the Instagram app. A Page or Instagram account can belong to one workspace
   only. Replies and AI replies go out with that workspace's own Page token.
   The `SOCIAL_*` environment variables and the `instagram-inbox` edge
   function remain only for the older single-workspace setup.
3. For Instant Form conversions, save the CRM dataset ID and its Conversions
   API token. WACRM adds the recommended Instant Form lifecycle rules without replacing saved rules.
4. For Click-to-WhatsApp, connect WhatsApp first, then click **Find WhatsApp
   dataset**. WACRM finds or creates the WhatsApp Business Account's dataset,
   uses the WhatsApp token unless another one is saved, and adds automatic
   Qualified (`QualifiedLead`) and Converted (`Purchase`) rules.
5. For Click-to-Instagram and Click-to-Messenger, connect Instagram &
   Messenger first, then click **Find
   Instagram & Messenger datasets**. Meta returns, or creates, the dataset of
   the Page and of its Instagram account. Events are sent with the saved Page
   token, which needs `page_events` (Messenger) and `instagram_manage_events`
   (Instagram); **Check tokens** warns when one is missing. WACRM adds
   automatic Qualified (`QualifiedLead`) and Converted (`Purchase`) rules.
   Connecting a different Page or Instagram account clears its dataset, so
   find the datasets again afterwards.
6. That's it: events are live. To try a channel first, point it at a
   separate test dataset with its Test Events code, check Events Manager →
   Test Events, then switch back to the real dataset and remove the code.

Once a workspace connects its Meta app, ad-referred WhatsApp, Instagram and
Messenger chats also become leads for it.

## Meta status on each lead

Every Meta lead shows a Meta status label in the contacts list and the
contact's lead list. It names the stage and its state, for example
*Qualified: Pending* or *Converted: Accepted*.

In the inbox list the label is a small icon next to the contact's tags, with
its meaning on hover and the full details on click:

| Icon | Meaning |
| --- | --- |
| Green Meta mark | Meta accepted the event |
| Red alert, with **Retry** for admins | Meta did not accept it |
| Yellow clock | Waiting, or being sent now |
| Grey minus | Not sent (no event queued, or skipped) |
| Amber warning | Delivery could not be confirmed (*Needs review*) |

The inbox's right panel has a **CAPI Events** tab (agents and up) with the
latest event, its status, the last delivery attempt, the failure reason,
**Retry** and **View logs** (admins), and every event of the lead.

**Retry** only requeues an event Meta answered with a definite failure. It
resends the same stored event and runs delivery at once, and the label then
shows Meta's answer. A second click on the same event is refused, and an event
whose delivery could not be confirmed is never retried from the inbox, so Meta
never counts a conversion twice. The event's `attempted_at` records each
delivery attempt. When a
lead is marked Qualified or Converted, by an agent or by AI, the event is sent
right away and the label refreshes until Meta answers. A failed delivery shows
the reason on the label, for example *Qualified: Failed · Meta connection*.
Admins also see Meta's reason code in the label's details.

## Server settings

The variables below are still supported for the single workspace named by
`CONVERSION_FEEDBACK_WORKSPACE_ID`. Values saved in a workspace's Meta app take
precedence over them.

| Variables | Purpose |
| --- | --- |
| `CONVERSION_META_{CRM,WHATSAPP,INSTAGRAM,MESSENGER}_DATASET_ID` and `_ACCESS_TOKEN` | Separate Meta destination and authorized token for each enabled route |
| `CONVERSION_META_{WHATSAPP,INSTAGRAM,MESSENGER}_ACCOUNT_ID` | Source account associated with that route's dataset |
| `CONVERSION_META_{CRM,WHATSAPP,INSTAGRAM,MESSENGER}_TEST_CODE` | Test Events code for each Meta dataset |
| `CONVERSION_GOOGLE_CUSTOMER_ID`, optional `CONVERSION_GOOGLE_MANAGER_ID` | Google Ads operating customer and optional manager |
| `CONVERSION_GOOGLE_CLIENT_EMAIL`, `CONVERSION_GOOGLE_PRIVATE_KEY` | Server credentials for an authorized Google service account with access to the Data Manager API and Google Ads destination |
| `CONVERSION_FEEDBACK_ALLOW_LIVE` | Set to `true` to send live events for this env-configured workspace. Workspaces with their own Meta app use the **Send to Meta** switch instead. Vercel previews only process test events. |

The worker sends the original Meta lead ID, WhatsApp click ID with its business
account ID, or the appropriate Instagram/Messenger scoped IDs. Google uses a
captured GCLID, GBRAID or WBRAID. The Google lead submission ID is included when
available alongside a click ID. Events without usable matching identifiers are
logged as skipped. This flow does not send contact phone, email, form answers
or customer names. Only activate destinations you are authorized to share data with.

## Testing and delivery

1. To test, use a separate test dataset and its Test Events code, then mark a
   lead from that channel Qualified. Verify it in Meta Test Events, then
   restore the real dataset and remove the code.
2. Migration `20261204160000` moved older test-mode rules and waiting events
   to live and turned **Send to Meta** on for existing workspaces.
3. Review **Recent events**. API acceptance is separate from attribution or
   campaign reporting. Use the response ID for provider diagnostics.
4. Configure a scheduler to call `GET /api/conversion-feedback/cron`. It
   processes every workspace that connected a Meta app. Events are normally
   sent within seconds; the scheduled run retries and catches up. Each run
   starts at a random workspace and gives every workspace an equal share of
   its 40 seconds; workspaces with events still waiting get another turn if
   time is left, and the response reports how many were `unfinished`. Use
   `Authorization: Bearer <CRON_SECRET>` with a Vercel scheduler or the
   app's existing `x-cron-secret` / `AUTOMATION_CRON_SECRET` convention.
   `GET /api/meta/health/cron` uses the same secret. It runs daily
   (`vercel.json`) and checks each workspace's own Meta app: token validity,
   expiry and permissions, WhatsApp number quality, and silent webhooks. The
   result appears in **Settings → Meta connection** and as a banner for the
   workspace's admins.
5. Keep the destination for a queued event stable across retries.

Retries preserve the original event ID and milestone time. Temporary network,
throttling and server errors are retried automatically. Fix configuration or
data errors before retrying a failed event. A recovered queue lease reclaims an
interrupted attempt without creating a second event row.
