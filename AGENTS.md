<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Agent Development Rules

## 1. Documentation

- Keep one source of truth per feature. Update the existing document instead of creating a duplicate.
- Document significant features before implementing them, and keep the documentation in line with the code as it changes.
- Keep documentation short and relevant, in `docs/`, and out of the production bundle unless the app needs it.
- Check and update the affected documentation in the same change before calling a feature complete.

## 2. Development

- When available, use the Superpowers skills for brainstorming, planning, debugging and implementation.
- When available, apply the Ponytail principles (the smallest change that fully solves the task) when writing, changing or refactoring code.
- Commit messages: a short first line in the imperative ("Add …", "Fix …"). The body explains why; the diff shows what.
- When opening a pull request, fill in the PR template, including the test plan.

## 3. Code quality

- Understand the existing architecture, and reuse existing helpers, before changing anything.
- Find and fix the root cause of a problem, not its symptom.
- Avoid unnecessary abstraction, duplication, dependencies and overengineering.
- Do not change unrelated features or files, and do not introduce breaking changes without need.
- Never use fake data, temporary workarounds or hardcoded values to hide an implementation problem.

## 4. Security and privacy

- Never hardcode or expose API keys, credentials, tokens or other secrets.
- Enforce authentication, authorization and workspace isolation on every route and job.
- Never bypass a security control to make a feature work.
- Store sensitive credentials with the existing `encrypt()` / `decrypt()` helpers (`src/lib/whatsapp/encryption.ts`). Never expose decrypted secrets through APIs, logs or frontend code.

## 5. WACRM-specific rules

- Scope every workspace-owned database read and write to the correct `account_id`. Code that uses the service role (`supabaseAdmin()`) bypasses RLS, so it must verify workspace ownership itself. Never trust an account, contact or conversation id from a request without checking it.
- Each client uses their own Meta app. Read Meta settings per workspace (`readMetaIntegration`, `metaAppIdFor`, `socialConnectionFor`); deployment env vars are only a fallback for older single-workspace installs. Webhooks must verify the signature with that workspace's app secret and drop entries for phone numbers, Pages or Instagram accounts the workspace does not own.
- Anything that sends without a person clicking (automations, flows, AI replies, broadcasts, the public API, outgoing webhooks) must check `workspaceFeatureAllowed()` first. A suspended or expired workspace sends nothing automatically, but its inbound messages are still received and stored.
- Never edit a migration in `supabase/migrations/` that has been applied. Add a new timestamped migration, enable RLS on new tables, and grant the least privilege needed (service role only unless users must read it).
- When adding a sensitive table or changing access permissions, update `supabase/ci/verify-schema.sql` so CI proves ordinary users cannot read it.
- Add or change user-facing text in every locale file together: `messages/en.json`, `messages/es.json`, `messages/pt.json` and `messages/ko.json`.

## 6. Testing and verification

- Before calling work complete, run `npm run typecheck`, `npm run lint`, the relevant tests (`npx vitest run`) and `npm run build`. Format only the files you changed (`npx prettier --write <files>`), not the whole repository.
- For database changes, apply the migrations to a local database and run `supabase/ci/verify-schema.sql`.
- Never claim a feature or fix is complete without verification. Report failed checks, untested parts and known limitations plainly.
