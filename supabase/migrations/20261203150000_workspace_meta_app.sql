-- The workspace's Meta integration row becomes its Meta app record: the client's own app,
-- the health of its access, and when each kind of verified webhook last arrived.
ALTER TABLE public.meta_lead_integrations
  ADD COLUMN app_id text CHECK (app_id ~ '^[0-9]{1,40}$'),
  ADD COLUMN app_name text CHECK (char_length(app_name) <= 200),
  ADD COLUMN token_type text CHECK (token_type IN ('system_user', 'user', 'page', 'app', 'unknown')),
  ADD COLUMN token_expires_at timestamptz,
  ADD COLUMN token_scopes text[] NOT NULL DEFAULT '{}',
  ADD COLUMN health_status text CHECK (health_status IN ('ok', 'warning', 'error')),
  ADD COLUMN health_error text CHECK (char_length(health_error) <= 500),
  ADD COLUMN health_checked_at timestamptz,
  ADD COLUMN whatsapp_webhook_at timestamptz,
  ADD COLUMN social_webhook_at timestamptz,
  ADD COLUMN leads_webhook_at timestamptz;

-- One Meta app serves one workspace, so a webhook signed by that app can only reach its own workspace.
CREATE UNIQUE INDEX meta_lead_integrations_app_idx ON public.meta_lead_integrations (app_id)
  WHERE app_id IS NOT NULL;
