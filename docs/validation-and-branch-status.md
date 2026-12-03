# Validation and branch status

This is a code-based verification guide for main at `fece0c0`. The expected results below are checks to run in an isolated preview, using two test workspaces and provider test assets. Provider behavior, deployed settings and production availability require separate verification.

| Area                          | Preview check                                                                                                                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth and platform admin       | Sign in, reset a password and accept an invite with a provisioned test login. Check that a regular user has no platform Admin entry. Verify that shared previews show sample data and block customer writes. Test writes in an isolated preview. |
| Team permissions              | Test owner/admin, agent and viewer against read and write actions. Confirm that users in workspace A cannot access workspace B's records or attachments.                                                                                          |
| Plans and billing | Set plan limits and role permissions in the test workspace, record and void a test payment, then verify trial, expiry and suspension behavior. |
| WhatsApp and social inbox     | Connect test senders, receive and reply, then check provider delivery. Replay a duplicate test delivery and verify the conversation and unread count. Exercise an assignment, note, template, reaction and supported attachment.                  |
| Contacts, leads and pipelines | Import a test CSV, inspect tags and custom fields, create a lead and a deal, update each, and confirm history and workflow views. Check the contact drawer and Meta feedback badges where a linked event exists.                                  |
| Templates and broadcasts      | Sync a test template, map variables and send to a small test audience. Verify recipient state, failed sends and interrupted-broadcast resume.                                                                                                     |
| Automations and Flows         | Run inbound and keyword examples, then verify delayed steps via cron. Verify waiting, branching, replies resuming the correct run, timeout, tag change, handoff and logs.                                                                                                  |
| AI                            | Save a test provider, try a draft and Playground, then test auto-reply, handoff and qualification. Verify that manual takeover prevents conflicting automatic replies.                                                                            |
| Lead intake and feedback      | Test Meta form capture and referrals, Google callback acknowledgement, and authenticated website intake. Check attribution, deduplication and qualification history. Queue test feedback and distinguish API receipt from provider matching.      |
| Reporting and notifications   | Compare dashboard totals and Ads Performance exports against known samples. Check date and source filters, notification seen state, browser permissions and presence.                                                                             |
| API, webhooks and MCP         | Verify scoped and revoked keys, synthetic outbound webhook delivery and signature validation, opt-in MCP writes, and test messaging through allowed scopes.                                                                                       |

## Branch status

All feature and audit branches are merged into main at `fece0c0`, including `feat/meta-connection-readiness`, `feat/ai-agent-single-page` and every `fix/audit-*` branch (AI schema parity, private chat attachments, preview isolation, workspace relationship integrity, dependency patches, AI provider transport, browser CI and MCP Dependabot monitoring). There are no unmerged feature branches.

Being in source does not mean a deployment has these changes. Each environment also needs the matching migrations, server settings and provider configuration:

| Change | Release guide |
| --- | --- |
| AI provider settings, qualification, webhook manager, inbound AI reply claim and generation lease | [AI settings and webhook schema](ai-webhook-schema-release.md) |
| Private chat attachments | [Make chat attachments private](private-chat-media-release.md) |
| Preview isolation | [Auth emails](auth-emails.md) (`WACRM_ISOLATED_PREVIEW_PROJECT_REF`, `WACRM_LIVE_SUPABASE_PROJECT_REF`) |
| Same-workspace relationships | [Architecture and operations](architecture-and-operations.md#release-and-recover) |
| Super Admin, Plans and Roles, Billing & access | [Workspace administration](workspace-administration.md), [auth emails](auth-emails.md) |

When new development branches merge, update the relevant product or operations page and record the verified release revision here.
