# Meta Lead Ads + Conversions API: research, audit and master plan

Status: research only. Nothing in this document has been implemented.
Date: 2026-12-03. Meta docs read on this date (Graph API **v27.0** is the version used in Meta's current examples).

---

## Part A: What Meta's docs say (point by point)

### A1. Getting leads into the CRM (Lead Ads)

| # | Fact from the docs | Source page |
|---|---|---|
| 1 | Two official ways to fetch leads: **Webhooks** (near real time, delay "up to a few minutes") and **Graph API bulk read**. Manual CSV is "not recommended" and only a stopgap. | retrieving, conversion-leads step 1 |
| 2 | Webhook setup: Page object, field **`leadgen`**. The Page must install the app with `POST /{page-id}/subscribed_apps?subscribed_fields=leadgen` using a **Page access token**. `GET /{page-id}/subscribed_apps` shows installed apps. Webhooks only fire if the Page has not disabled the App platform. | webhooks-integration |
| 3 | Webhook payload: `object=page`, `entry[].changes[].field=leadgen`, `value` = `leadgen_id`, `page_id`, `form_id`, `adgroup_id`, `ad_id`, `created_time`. It holds **no PII**; you must call `GET /{leadgen_id}`. | webhooks-integration, retrieving |
| 4 | Permissions to install the app and read leads: `leads_retrieval`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`, `ads_management`, plus `pages_manage_ads` for all lead and ad data. The token must come from someone who can do the **ADVERTISE** task on the Page. | webhooks-integration, retrieving |
| 5 | Use a **long-lived Page token** so lead fetching does not stop when a token expires. | retrieving |
| 6 | Bulk read: `GET /{form_id}/leads` or `GET /{ad_id}/leads`, cursor paging, filter `filtering=[{"field":"time_created","operator":"GREATER_THAN","value":<unix>}]` (`LESS_THAN`, `GREATER_THAN`, `GREATER_THAN_OR_EQUAL`). A form can hold far more leads than one ad. | retrieving |
| 7 | `field_data` does **not** include optional consent checkboxes. Read them with the `custom_disclaimer_responses` field (`checkbox_key`, `is_checked`). | retrieving |
| 8 | Leads with no `ad_id`: organic (`is_organic=1`), Ad Preview submissions, or a requester with no advertiser rights on the ad account. | retrieving |
| 9 | **Lead read rate limit = 200 × 24 × (leads created on the Page in the last 90 days) per 24h.** | retrieving |
| 10 | Leads Access Manager: if the business has customised lead access, a Page admin may **not** be able to read leads even with a valid token. This is a common "403 on lead fetch" cause. | retrieving |
| 11 | Testing: Lead Ads Testing Tool (not usable while the app is in dev mode), **one test lead per form** (delete it to make another), and "Track status" shows webhook delivery and HTTP code. API: `POST /{form_id}/test_leads` (custom `field_data`, `custom_disclaimer_responses`), `GET /{form_id}/test_leads`, `DELETE /{lead_id}`. Test leads are organic, with no ad. | testing-troubleshooting |
| 12 | Graph rate limiting: Platform limits plus **Business Use Case (BUC)** limits. Usage comes back in response headers (`X-App-Usage`, `X-Business-Use-Case-Usage`). Stop calling when throttled, and spread calls out. | rate-limiting |
| 13 | `fbsamples/lead-ads-webhook-sample` is **archived (June 2025)** C#/AWS demo code. Treat it as reference only. | GitHub |

### A2. Conversion Leads (sending CRM stages back to Meta)

| # | Fact | Source |
|---|---|---|
| 1 | Conversion Leads optimisation supports **only native Lead Ads (Instant Forms)**. The FAQ also mentions Website Forms. Use this payload spec **only** for Lead Ads, not for website leads. | payload-spec, step 3, FAQ |
| 2 | Required fields: `event_name` (free-form CRM stage name), `event_time` (unix seconds, when the stage changed), `action_source="system_generated"`, `user_data`, `custom_data.event_source="crm"`, `custom_data.lead_event_source="<CRM name>"`. Without the two custom_data fields, the event is **not** counted as a Conversion Leads event. | payload-spec, step 3 |
| 3 | Matching priority: **`lead_id` (15–17 digits) highest**, click ID highest, hashed `em` highest, hashed `ph` high, other hashed PII medium. At least one identifier is required. **An invalid `lead_id` gets the event rejected.** | payload-spec |
| 4 | Send **all stages, including the raw/initial lead**. Example: 100 leads → 100 + 70 + 30 + 15 = **215 events**. At least **2 stages, ideally 3+**. Sending only "Sale" is not enough. | step 3, FAQ, platforms |
| 5 | With batching, send the **full status-change history**, not a snapshot. 3 changes between batches means 3 events. | step 3 |
| 6 | Upload **at least daily**; real time is ideal. Up to **1,000 events per batch**, but **one bad event drops the whole batch**, so use small batches and retries. | step 3, FAQ |
| 7 | Backfill only **7 days** (`event_time` vs upload time). Never fake `event_time`. `event_time` must be **after lead creation** or the event may be discarded. | step 3 |
| 8 | Fit criteria: **≥200 leads/month**, optimised stage within **28 days**, conversion rate **1%–40%**, **≥60% lead coverage** (share of leads that have uploaded events). | overview, platforms, step 4 |
| 9 | Events Manager flow: create a **CRM dataset** ("Connect data sources → CRM"), send data, pass verification (7 days of data, need not be consecutive), **configure the funnel** (order stages, mark "positive" stages, remove negative or test stages, pick the earliest optimisation stage), funnel analysis (≥14 days of data), then a learning phase of 2–4 weeks (FAQ says 1–2 months). Share the dataset with the ad account. | steps 2, 4, 5, 6 |
| 10 | **Do not switch the dataset after the integration completes.** That restarts training. | FAQ, step 2 |
| 11 | Events should appear in Events Manager within about an hour. A green check on "Send a CRM event" appears after about a day. | step 3 |
| 12 | Find the lead ID in the webhook `leadgen_id`, the Graph `id` field, CSV column 1, or Zapier/LeadsBridge `id`. | how-to-find-lead-id |

### A3. Conversions API core

* Endpoint `POST https://graph.facebook.com/{ver}/{DATASET_ID}/events`. The token is a system-user token (or one generated in Events Manager). `test_event_code` sends to the Test Events tab.
* `event_id` + `event_name` deduplicate Pixel and server events. `fbp` and `external_id` can also dedupe. Offline events dedupe only against offline events (`order_id` or user based, 7-day window).
* Hash PII with **SHA-256** after normalising (lowercase, trim; phone digits only with country code). **Do not hash** `lead_id`, `fbc`, `fbp`, `client_ip_address`, `client_user_agent`, `madid`, or the messaging IDs.
* **`fbc` format: `fb.{subdomainIndex}.{creationTimeMs}.{fbclid}`.** Use `1` when generated server-side. The fbclid is case sensitive. Store it, or set the `_fbc` cookie for 90 days. `fbp` = `fb.1.{ms}.{random}`.
* `external_id` = your stable user ID, the same across Pixel and CAPI. It is ignored for business-messaging matching without `ctwa_clid`.
* Verification: events should show in Events Manager within about 20 minutes. Watch **Event Match Quality (aim ≥ 6.0)**, freshness/delay, and dedup rate. The **Dataset Quality API** exposes these metrics in bulk for partner dashboards.
* Errors: 2xx is OK, 4xx gives few details. Retry network failures. Support suggests a timeout of about 1.5s.
* Offline/store events: `action_source="physical_store"`, upload within **62 days**, though `event_time` older than 7 days rejects the whole request under the general rule.

### A4. WhatsApp / Messenger / Instagram (Business Messaging CAPI)

* `action_source="business_messaging"`, `messaging_channel` = `whatsapp` | `messenger` | `instagram`.
* user_data: WhatsApp `whatsapp_business_account_id` + `ctwa_clid`; Messenger `page_id` + `page_scoped_user_id`; Instagram `instagram_business_account_id` + `ig_sid`.
* **New: WhatsApp without ctwa_clid.** Send `page_id` + hashed `em`/`ph`/`fn`/… . This only attributes ad interactions from the last 7 days, works only in some countries, and `external_id` alone is useless here.
* Events: Purchase, **LeadSubmitted**, **QualifiedLead**, InitiateCheckout, AddToCart, ViewContent, OrderCreated/Shipped/Delivered/Canceled/Returned, CartAbandoned, RatingProvided, ReviewProvided. Purchase needs `value` + `currency`.
* Dataset API: `POST /{PAGE_ID|WABA_ID|IG_USER_ID}/dataset` returns or creates the linked dataset (one dataset per Page).
* Permissions: `page_events`, `whatsapp_business_management` + `whatsapp_business_manage_events`, `instagram_manage_events`, plus the Marketing API Access Tier.
* **Meta does not dedupe messaging events.** The partner must dedupe.
* Optimisation: purchase optimisation exists for Click-to-WhatsApp and Click-to-Messenger, not for Instagram.

### A5. SaaS / multi-client (platform)

* App Review: Advanced/Full access for `ads_management`, `ads_read`, `pages_read_engagement`, `pages_show_list`, `business_management`, plus Marketing API Access Tier. Tiers were renamed Limited/Full, and the Full threshold is now **500 calls in 15 days at <10% errors** (some pages still say 1,500).
* Auth option 1: **Meta Business Extension (MBE)** (private `manage_business_extension` permission, channel `CONVERSIONS_API`, returns a system-user token, `pixel_id`, `business_id`, `external_business_id`). Option 2: the client creates a system-user token in Events Manager and shares it with the dataset ID.
* Send **`partner_agent`** on every request (one app, one agent string).
* Offer a **UI for stage mapping** (CRM stage → `event_name`). Pilot with a few advertisers first.
* Partner build estimate: 3–7 weeks. Advertiser onboarding to full optimisation: about 1–2 months.

---

## Part B: What this repo already has (audit)

| Area | Implemented | Where |
|---|---|---|
| Instant Form webhook | ✅ GET verify + POST with `x-hub-signature-256` HMAC, capped body, page_id check, IDs kept as strings (big-int safe), returns 503 so Meta retries | `src/app/api/meta/leads/webhook/route.ts`, `src/lib/meta/lead-ads.ts` |
| Shared Messenger callback also handles `leadgen` | ✅ | `src/app/api/social/webhook/[channel]/route.ts` |
| Lead fetch | ✅ `GET /{lead}` with `field_data,platform,form_id,ad_id,adset_id,campaign_id,created_time`, falls back to fewer fields on 400/403 | `lead-ads.ts` |
| Contact match/create | ✅ by phone, else unique email, advisory locks, idempotent `meta_event_key` | migration `20261121130000_meta_lead_integration.sql` |
| Ad enrichment | ✅ ad/adset/campaign names (optional ads token) | `supabase/functions/_shared/meta-ad-attribution.ts` |
| Manual backfill | ✅ admin, per form ID, 20 leads per call, cursor, form ownership check | `src/app/api/meta/leads/backfill/route.ts` |
| CTWA / CTM / CTIG referrals → leads | ✅ `ctwa_clid`, source_id, headline, trigger-based lead creation | WhatsApp webhook, `record_meta_social_lead` |
| Lead status model + history | ✅ 10 statuses, `lead_status_history` written on every change | `20261121120000_lead_management.sql` |
| Conversion feedback queue | ✅ rules per source×stage, transactional enqueue on status change, lease/claim, retries with exponential backoff, `needs_review` for uncertain messaging sends, destination pinning, test/live modes | `20261121150000_*`, `20261121160000_*`, `src/lib/conversions/*` |
| CRM payload | ✅ `system_generated`, `user_data.lead_id`, `custom_data.event_source=crm`, `lead_event_source=WACRM`, event_time forced after lead creation, 7-day guard, prior stages auto-queued before later ones | `providers.ts`, `enqueue_conversion_feedback` |
| Messaging payload | ✅ `business_messaging` with correct user_data per channel; `LeadSubmitted` / `QualifiedLead` | `providers.ts` |
| Google side | ✅ Data Manager API, gclid/gbraid/wbraid | `providers.ts`, `google-intake.ts` |
| Settings UI | ✅ rules, delivery history, process-queue button, credential indicators | `src/components/settings/conversion-feedback-settings.tsx` |
| Cron | ✅ `/api/conversion-feedback/cron`, **daily at 02:00** | `vercel.json` |
| Plan entitlement | ✅ `capi` feature flag + usage counter | `workspace-plan.ts`, `platform/commercial.ts` |

---

## Part C: Gap analysis (docs vs code)

Severity: 🔴 blocks a correct or scalable product · 🟠 hurts optimisation quality · 🟡 nice to have.

| # | Gap | Why it matters (doc reference) | Sev |
|---|---|---|---|
| G1 | **Single-tenant by env vars.** `META_LEAD_WORKSPACE_ID`, `META_LEAD_PAGE_*`, `CONVERSION_FEEDBACK_WORKSPACE_ID`, and `CONVERSION_META_*` all pin one workspace. The cron processes one workspace only. | The repo already sells a `capi` plan feature, but only one client can use it. Platform docs (A5) need per-client tokens, datasets and `partner_agent`. | 🔴 |
| G2 | **No in-app Meta connect.** No Facebook Login for Business, no Page picker, no automatic `POST /{page}/subscribed_apps?subscribed_fields=leadgen`, no `GET subscribed_apps` health check. | A1-2, A1-4. Today an admin must paste tokens into env vars. | 🔴 |
| G3 | **Instant Form funnel limited to 3 stages** (`new`, `qualified`, `converted`). The DB check constraint and UI block `interested`, `in_process`, `completed`, etc. | A2-4 wants every positive stage sent (2 minimum, 3+ ideal). More stages also give Meta's funnel AI more to work with. | 🟠 |
| G4 | **No automatic reconciliation of missed webhooks.** Backfill is manual, per form, 20 per call. | A1-1 and A2-8. A missed webhook means a missing raw-lead event and lower **lead coverage (≥60%)**. | 🟠 |
| G5 | **Upload cadence is daily at 02:00 only.** | A2-6 says daily is the minimum and real time is ideal. Freshness affects EMQ and model learning. A dropped day eats into the 7-day backfill window. | 🟠 |
| G6 | **lead_id only, no hashed `em`/`ph` fallback** (a deliberate privacy choice). | A2-3: when `lead_id` is missing (CSV-imported leads, partner leads), events are skipped. Hashed PII is also the only route for WhatsApp leads with no `ctwa_clid` (A4). | 🟠 (needs a product decision) |
| G7 | **No `partner_agent`.** | Required for a platform (A5). | 🟡→🔴 for SaaS |
| G8 | **One event per HTTP request.** | Fine for correctness. Small batches (≤50) would cut API calls but enlarge the blast radius (one bad event drops the batch). Keep 1 per call or batch per lead. | 🟡 |
| G9 | **No rate-limit awareness** (`X-Business-Use-Case-Usage`, `X-App-Usage`, error codes 4/17/32/613 only retried). No backoff based on the usage %. | A1-9, A1-12, needed once there are many tenants. | 🟡→🟠 |
| G10 | **No token health checks** (`debug_token`, expiry, missing scopes, Leads Access Manager 403 diagnosis). | A1-5, A1-10. Silent lead loss is the worst failure. | 🟠 |
| G11 | **`custom_disclaimer_responses` and `is_organic` not fetched.** | A1-7 (consent evidence), A1-8 (organic vs paid in reports). | 🟡 |
| G12 | **Website (non-Meta-form) leads have no Meta attribution.** `fbclid`, `_fbc` and `_fbp` are not captured. `website_form` only maps to Google. | A3 fbc/fbp. Website leads from Meta ads cannot be reported to Meta (standard CAPI `Lead` with `action_source=website`, `event_id` dedupe with Pixel). | 🟠 |
| G13 | **Messaging limited to LeadSubmitted/QualifiedLead.** No `Purchase` (value + currency) and no order events. Lead editor has no deal value. | A4: purchase optimisation for CTWA/CTM needs `Purchase` with value. | 🟠 |
| G14 | **Messaging dedupe** relies on the unique (lead, stage, test_mode) key. Good, but the re-queue after `needs_review` needs a clear operator flow (an uncertain send could double count, and Meta will not dedupe). | A4 "Meta does not dedupe". | 🟡 (verify UX) |
| G15 | **No dataset auto-provisioning** (`POST /{page|waba|ig}/dataset`). Dataset IDs come from env. | A4 Dataset API, A5. | 🟠 |
| G16 | **No quality dashboard.** No EMQ, freshness, lead-coverage %, stage counts vs the 200 leads/month and 1–40% guidance. | A2-8, A3 Dataset Quality API. Shows the advertiser whether they are eligible. | 🟡 |
| G17 | **Graph version `v27.0` hard-coded** in two files. | Docs warn that deprecated versions get events discarded. Centralise it. | 🟡 |
| G18 | **No test-lead tooling in the app** (`POST /{form}/test_leads`, delete). | A1-11. Makes onboarding self-serve. | 🟡 |
| G19 | **Webhook does Graph fetches inline** (`maxDuration 60`). A multi-lead burst runs sequentially. | Works today, but with many tenants an inbox-style queue (ack fast, process async) is safer. | 🟡 |
| G20 | **Docs/onboarding:** no in-app checklist for the CRM dataset, funnel config, "don't change dataset", or sharing the dataset with the ad account. | A2-9, A2-10. | 🟡 |

---

## Part D: Master plan

Ordering principle: fix correctness and coverage for the current single workspace first (cheap, high value), then make it multi-tenant (big), then quality and extra channels.

### Phase 0: Decisions to make before building (no code)

1. **SaaS or single-company?** If WACRM will serve many clients (the plans and platform-admin code suggest yes), Phase 2 is mandatory.
2. **Hashed PII policy (G6):** allow opt-in per workspace to send SHA-256 `em`/`ph` as a fallback? Needs a privacy/ToS note and a DPA line.
3. **Meta app & App Review owner:** one WACRM Meta app (recommended by Meta: "one app, one partner_agent") vs each client bringing their own app.
4. **Auth path:** Facebook Login for Business (self-serve, needs App Review) vs MBE (needs Meta allow-listing) vs a pasted system-user token (fastest MVP).
5. **Deal value** on leads (for `Purchase` value/currency). Is that in scope?

### Phase 1: Harden the current integration (single workspace) · ~1–1.5 weeks

| Step | What | How | Touches |
|---|---|---|---|
| 1.1 | Full funnel mapping (G3) | Relax `conversion_feedback_rules_source_stage_check` for `meta_instant_form` to all *positive* statuses (`new, interested, in_process, qualified, converted, completed`). Keep negatives (`junk`, `not_interested`, `no_response`, `busy`) local. Extend `enqueue_conversion_feedback`'s "prior stages first" loop to follow the configured stage order rather than the hard-coded new→qualified→converted. UI: stage select from the enum, plus a funnel-order preview. | new migration, `conversion-feedback-settings.tsx`, `providers.ts` tests |
| 1.2 | Real-time-ish delivery (G5) | Trigger `runConversionQueue` right after a status change (fire-and-forget from the API route that changes status), and run the cron **hourly** (or every 15 min where the host allows). | `vercel.json`, lead status route |
| 1.3 | Automatic reconciliation (G4) | New cron `meta-leads/reconcile`: for each known form of the Page (`/{page}/leadgen_forms`), `GET /{form}/leads?filtering=time_created>last_sync-1h`, page through, `storeFormLead` (already idempotent). Store `last_synced_at` per form. Respect the A1-9 rate formula. | new route, `lead-ads.ts`, small table `meta_lead_form_sync` |
| 1.4 | Extra lead fields (G11) | Add `is_organic`, `custom_disclaimer_responses` to `leadFields`, store them in `attribution` / `form_answers`, show consent ticks on the lead view. | `lead-ads.ts`, contact-leads UI |
| 1.5 | Central Graph version (G17) | Make `META_GRAPH_VERSION` one constant, used by `readGraphObject`, `providers.ts` and `meta-api.ts`. | 3 files |
| 1.6 | Rate-limit + token diagnostics (G9, G10) | Parse `X-Business-Use-Case-Usage` / `X-App-Usage`, back off at about 80%. Add a "Check connection" button that calls `debug_token` (scopes, expiry), `GET /{page}/subscribed_apps` (leadgen present?) and a test `GET /{page}/leadgen_forms` (catches the Leads Access Manager 403), with clear errors. | `meta-ad-attribution.ts`, settings |
| 1.7 | Coverage metric (G16-lite) | SQL view: Instant Form leads in the last 28 days vs leads with an accepted `new` event. Show "lead coverage %" (target ≥60%) and per-stage counts and conversion rates (target 1–40%). | migration (view), settings card |

### Phase 2: Multi-tenant Meta connection (SaaS) · ~3–5 weeks + App Review time

| Step | What | How |
|---|---|---|
| 2.1 | Data model | `meta_connections(account_id, business_id, page_id, page_name, ig_user_id, waba_id, token_ciphertext, token_type, scopes[], expires_at, status, last_checked_at)` and `meta_datasets(account_id, kind crm|messaging_whatsapp|messaging_messenger|messaging_instagram|web, dataset_id, linked_asset_id, locked_at)`. Encrypt tokens (pgsodium/Vault or app-level AES-GCM with a KMS key). RLS: admin read of non-secret columns only. |
| 2.2 | Connect flow | Facebook Login for Business (config ID) with scopes `leads_retrieval, pages_manage_metadata, pages_show_list, pages_read_engagement, pages_manage_ads, ads_management, ads_read, business_management, page_events, whatsapp_business_manage_events, instagram_manage_events`. Exchange for a long-lived Page token (or a business system-user token). Page picker → `POST /{page}/subscribed_apps?subscribed_fields=leadgen` (keep the existing Messenger fields). Fallback: "paste system-user token + dataset ID" (Meta's option 2). |
| 2.3 | Webhook routing | One app-level `/api/meta/leads/webhook`. Resolve `entry.id` (page_id) to `meta_connections.account_id` instead of `META_LEAD_PAGE_ID`. Verify the signature with the single app secret. Ack fast, then enqueue into a `meta_lead_inbox` table processed by a worker (G19). |
| 2.4 | Datasets | CRM dataset: the user picks or creates it in Events Manager (Meta has no public "create CRM dataset" API in these docs), then pastes or selects it. Store it and **lock** it (warn: changing it restarts training). Messaging datasets: auto `POST /{waba_id|page_id|ig_user_id}/dataset` (G15). |
| 2.5 | Per-tenant sender | Move `metaConfig()` from env to a DB lookup. Add `partner_agent` (G7). Cron loops over every account with the `capi` entitlement and pending events (keep per-account claim and lease). |
| 2.6 | Migration of the existing env setup | One-off script: env values → `meta_connections` for the current workspace. Keep the env fallback for one release. |
| 2.7 | App Review pack | Screencasts per permission (connect, lead arrives, status change, CAPI event in Test Events). Reach Marketing API Full Access (500 calls / 15 days, <10% errors). |

### Phase 3: More signal sources · ~2–3 weeks

| Step | What | How |
|---|---|---|
| 3.1 | Website leads from Meta ads (G12) | Capture `fbclid` on the website form endpoint, build `fbc = fb.1.{firstSeenMs}.{fbclid}`, accept `_fbp`/`_fbc`, IP and user agent from the form POST. New source route `website_form` + `ads_platform='meta'`. Send standard CAPI `Lead` (`action_source=website`, `event_id` shared with the Pixel for dedupe, hashed em/ph if Phase 0.2 allows). **Not** the Conversion Leads spec (docs forbid it). |
| 3.2 | Messaging Purchase (G13) | Add `deal_value`, `currency` to leads (or reuse pipeline deals). Allow `converted → Purchase` rules for whatsapp/messenger with value. Keep "Meta won't dedupe": one event per lead/stage, and an operator must resolve `needs_review` before any resend. |
| 3.3 | WhatsApp without ctwa_clid | If 0.2 = yes: send `page_id` + hashed ph/em within 7 days of the ad interaction. Mark as best-effort in the UI. |
| 3.4 | Offline/store sales (optional) | `action_source=physical_store`, `order_id` dedupe, upload within 62 days, only for clients running Omni campaigns. |

### Phase 4: Quality, onboarding and ops · ~1–2 weeks

* **Dataset Quality API** dashboard per workspace: EMQ (target ≥6), event delay, dedup and coverage (G16).
* **Onboarding checklist** in Settings mirroring Meta's 6 steps: connect Page → create CRM dataset → map stages → send test (Test Events code) → 7 days of data → configure the funnel in Events Manager → share the dataset with the ad account → choose the "Conversion Leads" goal. Each step gets a status pill (G20).
* **Test-lead button**: `POST /{form}/test_leads` + delete, plus a link to the Lead Ads Testing Tool "Track status" (G18).
* **Alerts**: failed/needs_review events, token expiring in under 7 days, webhook silence (no leadgen in N hours while ads run), coverage below 60%.
* **Retention**: purge raw webhook payloads; keep `lead_id` forever (Meta: "store lead_id whenever possible").

### Phase 5: Testing plan (for every phase)

1. Unit tests: payload builders per source (exact JSON vs the doc examples), hashing normalisation vectors, fbc builder, rule constraints.
2. Integration: replay real webhook fixtures (signature valid/invalid, duplicate, numeric IDs), reconciliation idempotency, cron multi-tenant isolation (RLS).
3. Meta sandbox: Lead Ads Testing Tool → lead appears once → status changes → events visible in **Test Events** with `lead_event_source` and `event_source` set → Diagnostics tab clean.
4. Pilot: 1–2 real advertisers with ≥200 leads/month for 7–14 days before general availability (Meta's own advice for platforms).

### Effort summary

| Phase | Effort | Value |
|---|---|---|
| 0 Decisions | 1–2 days | unblocks everything |
| 1 Hardening | ~1–1.5 weeks | better optimisation for the current client right away |
| 2 Multi-tenant | ~3–5 weeks + App Review | makes the `capi` plan sellable |
| 3 New sources | ~2–3 weeks | more attributed conversions |
| 4 Quality/onboarding | ~1–2 weeks | self-serve, less support |

---

## Part E: Pages read and how

`developers.facebook.com` is blocked by DNS in the build container, so all pages were read through the Firecrawl connector. Read in full: lead-ads/retrieving, lead-ads/quickstart/webhooks-integration, lead-ads/testing-troubleshooting, conversion-leads overview, steps 1, 2, 3 and 5, payload-specification, FAQ, conversions-api-crm-for-platforms, business-messaging, offline-events, fbp-and-fbc. Read as summaries: lead-ads overview, steps 4 and 6, how-to-find-the-lead-id, customer-information-parameters, server-event, external-id, using-the-api, get-started, verifying-setup, best-practices, deduplicate, support, dataset-quality-api, set-up-as-a-platform, Graph rate-limiting. GitHub `fbsamples/lead-ads-webhook-sample` README read (repo archived). **Not read:** `payload-helper` (an interactive tool), the `conversions-api` overview root, and `llms.txt`.
