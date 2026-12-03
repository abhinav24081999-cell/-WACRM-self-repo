-- Each workspace connects its own Meta app for Instant Form leads and Conversions API events.
-- Secrets are encrypted by the application before they reach this table.
CREATE TABLE public.meta_lead_integrations (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  page_id text CHECK (page_id ~ '^[0-9]{1,40}$'),
  app_secret text,
  verify_token text,
  page_access_token text,
  ads_access_token text,
  crm_dataset_id text CHECK (crm_dataset_id ~ '^[0-9]{1,40}$'),
  crm_access_token text,
  crm_test_code text CHECK (char_length(crm_test_code) BETWEEN 1 AND 64),
  whatsapp_business_account_id text CHECK (whatsapp_business_account_id ~ '^[0-9]{1,40}$'),
  whatsapp_dataset_id text CHECK (whatsapp_dataset_id ~ '^[0-9]{1,40}$'),
  whatsapp_access_token text,
  whatsapp_test_code text CHECK (char_length(whatsapp_test_code) BETWEEN 1 AND 64),
  live_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A Page delivers its leads to one workspace.
CREATE UNIQUE INDEX meta_lead_integrations_page_idx ON public.meta_lead_integrations (page_id)
  WHERE page_id IS NOT NULL;

ALTER TABLE public.meta_lead_integrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meta_lead_integrations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meta_lead_integrations TO service_role;

-- Only Qualified and Converted reach Meta. Earlier and negative stages stay in the CRM.
-- Messaging channels have no Meta event for a conversion without a purchase amount, so they send Qualified only.
DELETE FROM public.conversion_feedback_rules
WHERE (source = 'meta_instant_form' AND stage NOT IN ('qualified', 'converted'))
   OR (source IN ('whatsapp', 'instagram_dm', 'messenger') AND stage <> 'qualified');

ALTER TABLE public.conversion_feedback_rules
  DROP CONSTRAINT conversion_feedback_rules_source_stage_check,
  ADD CONSTRAINT conversion_feedback_rules_source_stage_check CHECK (
    (source = 'meta_instant_form' AND stage IN ('qualified', 'converted')
      AND destination ~ '^[A-Za-z][A-Za-z0-9_ ]{0,79}$')
    OR (source IN ('whatsapp', 'instagram_dm', 'messenger') AND stage = 'qualified'
      AND destination = 'QualifiedLead')
    OR (source IN ('google_lead_form', 'website_form') AND stage IN ('qualified', 'converted')
      AND destination ~ '^[1-9][0-9]{0,19}$')
  );

-- Queued events for stages that no longer have a rule are not sent.
UPDATE public.conversion_feedback_events SET state = 'skipped', reason = 'rule_changed', lease_until = NULL
WHERE stage NOT IN ('qualified', 'converted') AND state IN ('pending', 'retrying');

-- A lead marked Converted was also qualified. Queue Qualified first so Meta receives the stages in order.
CREATE OR REPLACE FUNCTION private.queue_feedback_on_status_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_qualified_at timestamptz;
BEGIN
  IF NEW.status NOT IN ('qualified', 'converted') THEN RETURN NEW; END IF;
  SELECT * INTO STRICT v_lead FROM public.leads WHERE id = NEW.lead_id;
  IF NEW.status = 'converted' THEN
    SELECT min(changed_at) INTO v_qualified_at FROM public.lead_status_history
    WHERE lead_id = NEW.lead_id AND status = 'qualified';
    PERFORM private.enqueue_conversion_feedback(v_lead, 'qualified', coalesce(v_qualified_at, NEW.changed_at), true);
  END IF;
  PERFORM private.enqueue_conversion_feedback(v_lead, NEW.status, NEW.changed_at, true);
  RETURN NEW;
END;
$$;

-- Instant Form events no longer wait for a raw-lead event. Converted still waits while its Qualified event is in flight.
CREATE OR REPLACE FUNCTION public.claim_conversion_feedback(p_account_id uuid, p_allow_live boolean)
RETURNS SETOF public.conversion_feedback_events LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- A previous worker might have sent the messaging event before losing the lease.
  UPDATE public.conversion_feedback_events
  SET state = 'needs_review', reason = 'messaging_delivery_uncertain', lease_until = NULL
  WHERE account_id = p_account_id AND source IN ('whatsapp','instagram_dm','messenger')
    AND state = 'sending' AND lease_until <= now() AND (test_mode OR p_allow_live);
  UPDATE public.conversion_feedback_events SET state = 'failed', reason = 'retry_limit', lease_until = NULL
  WHERE account_id = p_account_id AND (test_mode OR p_allow_live) AND state = 'sending' AND attempts >= attempt_limit AND lease_until <= now();
  UPDATE public.conversion_feedback_events AS event SET state = 'skipped', reason = 'rule_changed', lease_until = NULL
  WHERE event.account_id = p_account_id AND (event.test_mode OR p_allow_live) AND (event.state IN ('pending','retrying') OR
    (event.state = 'sending' AND event.lease_until <= now()))
    AND NOT EXISTS (
      SELECT 1 FROM public.conversion_feedback_rules AS rule
      WHERE rule.account_id = event.account_id AND rule.source = event.source AND rule.stage = event.stage
        AND rule.destination = event.destination AND rule.test_mode = event.test_mode AND rule.delivery <> 'off'
    );
  RETURN QUERY WITH due AS (
    SELECT candidate.id FROM public.conversion_feedback_events AS candidate
    WHERE candidate.account_id = p_account_id AND (candidate.test_mode OR p_allow_live) AND candidate.attempts < candidate.attempt_limit
      AND (
        candidate.stage <> 'converted' OR NOT EXISTS (
          SELECT 1 FROM public.conversion_feedback_events AS qualified
          WHERE qualified.account_id = candidate.account_id AND qualified.lead_id = candidate.lead_id
            AND qualified.source = candidate.source AND qualified.stage = 'qualified'
            AND qualified.test_mode = candidate.test_mode AND qualified.state IN ('pending','sending','retrying')
        )
      )
      AND ((state IN ('pending','retrying') AND available_at <= now()) OR (state = 'sending' AND lease_until <= now()))
    ORDER BY available_at, id LIMIT 10 FOR UPDATE SKIP LOCKED
  ) UPDATE public.conversion_feedback_events AS event
  SET state = 'sending', attempts = event.attempts + 1, lease_until = now() + interval '2 minutes'
  FROM due WHERE event.id = due.id RETURNING event.*;
END;
$$;

REVOKE ALL ON FUNCTION private.queue_feedback_on_status_change(), public.claim_conversion_feedback(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_conversion_feedback(uuid, boolean) TO service_role;

-- A workspace that connected its Meta app is not discarded when its owner joins another workspace.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM workspace_plan_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM workspace_role_permissions WHERE account_id = v_old_account_id AND cardinality(denied) > 0
    UNION ALL SELECT 1 FROM workspace_subscriptions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM meta_lead_integrations WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;
