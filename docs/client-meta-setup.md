# Connecting your own Meta app to WACRM

WACRM works with your own Meta app. The app, your WhatsApp Business Account,
your Facebook Page and Instagram account, and what Meta charges for messages
all belong to your business. WACRM is the software you use with them.

In WACRM, **Settings → Meta Connections** has separate setup cards for
Meta Lead Forms, Facebook Messenger, WhatsApp and Conversions API. Expand
**Setup Guide** for service instructions or **Where do I find this?** beneath
a credential field. Shared credentials, webhooks and dataset setup are under
**Meta app settings**. Lead Forms and Messenger share the Facebook Page credentials.

The green **Connected** check appears after a live verification. WACRM checks
the Page token and the app's webhook fields for Lead Forms and Messenger. For
WhatsApp, it checks the phone, saved registration and app subscription.
Checks run when opening or revisiting a setup and after connection changes.
Use **Try again** if verification fails.

## 1. Create the app

1. Go to [developers.facebook.com](https://developers.facebook.com), choose
   **My Apps → Create app**, and pick the **Business** type. Create it inside
   your own Business Portfolio.
2. Add the products you need: **WhatsApp**, **Messenger**, **Instagram** and
   **Webhooks**.
3. Under **App settings → Basic**, copy the **App ID** and **App secret**.
   Add a privacy policy URL, then switch the app to **Live** mode.

Whether the app needs App Review depends on who owns it and what it touches.
An app owned by your own Business Portfolio, used by people with a role on
it, with your own WhatsApp Business Account, Page and Instagram account, can
usually use these permissions with Standard Access. If someone else's assets
are involved, or Meta asks for Advanced Access, App Review is required. Check
**App Review → Permissions and Features** in your app before going live, and
note who owns the app, the WhatsApp Business Account, the Page and the
datasets.

## 2. Create a token that never expires

1. In **Business settings → Users → System users**, add an **admin** system
   user.
2. Assign it your app, your WhatsApp Business Account and your Facebook Page
   with full control.
3. Choose **Generate new token**, select your app, set expiry to **Never**
   and tick these permissions:

| For | Permissions |
| --- | --- |
| WhatsApp | `whatsapp_business_management`, `whatsapp_business_messaging`; for Click-to-WhatsApp conversion events also `whatsapp_business_manage_events` |
| Lead forms | `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `pages_manage_ads` |
| Messenger | `pages_messaging`, `pages_manage_metadata` |
| Instagram | `instagram_basic`, `instagram_manage_messages` |
| Conversions API | `ads_management` or `business_management`; for Messenger and Instagram events also `page_events` and `instagram_manage_events` |

Tokens from Graph API Explorer expire within hours. WACRM warns when a
token is temporary, expiring, from another app or missing a permission.
Use **Check tokens** under **Meta app settings → Connection diagnostics** after saving them.
Each token is inspected on its own: if Meta refuses to inspect one, only that
token shows the error (Meta's code and subcode) and its expiry shows as
unknown; the other tokens are still checked. A permission granted only for
another WhatsApp Business Account is flagged too.

## 3. WhatsApp

1. In WhatsApp Manager, add your phone number and note its **phone number
   ID** and the **WhatsApp Business Account ID**.
2. Add a payment method for WhatsApp in **Business settings → Payments**.
   Meta bills your business directly.
3. In WACRM, **Settings → WhatsApp**, save the phone number ID, the
   WhatsApp Business Account ID and the token, then register the number.

## 4. Webhook

WACRM shows one callback URL (`/api/meta/webhook/<your workspace>`) and one
verify token. Save your App ID and App secret in WACRM first. In your Meta
app, use both for each product and tick these fields:

| Product | Fields |
| --- | --- |
| WhatsApp (`whatsapp_business_account`) | `messages` |
| Page | `messages`, `messaging_postbacks`, `messaging_referrals`, `leadgen` |
| Instagram | `messages`, `messaging_referral` |

Every delivery is checked with your App secret.

## 5. Facebook Page, Instagram and Messenger

1. Your Instagram account must be a **Professional** account linked to your
   Facebook Page. In the Instagram app, turn on **Settings → Messages →
   Connected tools → Allow access to messages**.
2. In WACRM, open **Settings → Meta Connections → Facebook Messenger**,
   save the Page ID and Page token, then click **Connect Instagram & Messenger**.
   WACRM finds the linked Instagram account and subscribes the Page to
   messages and lead forms. To set up lead intake by itself, open **Meta Lead
   Forms**, save the Page credentials and click **Subscribe Page to leads**.

## 6. Conversions API

Add your CRM dataset for lead forms, click **Find WhatsApp dataset** for
Click-to-WhatsApp, and **Find Instagram & Messenger datasets** for those chats.
That's all: from then on, every lead you, your team or the AI mark Qualified or
Converted goes to Meta by itself, and the inbox shows each lead's Meta status
(sent, pending, failed or not sent). **Settings → Conversion feedback** shows
which channels are working and has the one **Send to Meta** switch.

A Test Events code (under **Testing and extras**) is optional. Events sent
with it show in Events Manager → Test Events, but Meta still counts them for
your ads, so use a code only with a separate test dataset. The channel line
shows when Meta last accepted an event, which is how you know sending works.
**Check tokens** warns when a token is missing an events permission.

**Check connection** reads, with the token WhatsApp events are sent with,
the WhatsApp Business Account, the dataset Meta links to it, and the saved
dataset itself, and shows each result separately. When a dedicated
WhatsApp events token is saved, it also reads the dataset link with the
WhatsApp connection's own token, so you can tell which of the two Meta
accepts before removing one. It only reads: unlike
**Find or create WhatsApp dataset**, it never creates a dataset.

## Fix problems

**Fix problems** (next to **Check connection**) repairs what your saved
credentials can repair, then checks again:
- points the app's webhooks for the Page (lead forms, and Messenger when
  connected) and for WhatsApp at this workspace's callback URL, keeping
  fields that are already subscribed;
- subscribes the Page and the WhatsApp Business Account to the app, and pins
  the business account's deliveries to the workspace's callback;
- removes a dedicated WhatsApp events token that can't reach the business
  account, but only when the WhatsApp connection's own token reads the saved
  dataset.

The callback URL is the production address: Vercel's production domain,
else `NEXT_PUBLIC_SITE_URL`, even when settings were opened on a
per-deployment URL (Meta can't verify a protected preview URL, error 2201).
Placeholder hosts such as `crm.example.com` are ignored. Before asking Meta,
Fix calls the callback itself with a random verify token (never the real
one) and stops if WACRM's webhook route doesn't answer.

It never subscribes with a token issued by another app, never creates a
dataset and never shows a secret. Whatever is still broken comes back as a
prompt with IDs and Meta error codes, ready to copy to an assistant.

## Daily health check

Once a day WACRM checks your connection with your own app:
- whether each token is still valid, when it expires, and whether it has
  the permissions above;
- your WhatsApp number's quality rating;
- whether Meta still delivers webhooks while you send replies.

If something needs attention, workspace admins see a banner with a **Fix
it** link to **Settings → Meta Connections**. You can also run the same
check at any time with **Check tokens**.
