-- Click-to-WhatsApp, Instagram and Messenger leads also report Converted to Meta, as a Purchase.
-- Meta requires a Purchase amount and currency, so a lead now has a deal value.
ALTER TABLE public.leads
  ADD COLUMN deal_value numeric(14,2) CHECK (deal_value >= 0),
  ADD COLUMN deal_currency text CHECK (deal_currency ~ '^[A-Z]{3}$');

GRANT INSERT (deal_value, deal_currency), UPDATE (deal_value, deal_currency) ON public.leads TO authenticated;

ALTER TABLE public.conversion_feedback_rules
  DROP CONSTRAINT conversion_feedback_rules_source_stage_check,
  ADD CONSTRAINT conversion_feedback_rules_source_stage_check CHECK (
    (source = 'meta_instant_form' AND stage IN ('qualified', 'converted')
      AND destination ~ '^[A-Za-z][A-Za-z0-9_ ]{0,79}$')
    OR (source IN ('whatsapp', 'instagram_dm', 'messenger') AND (
      (stage = 'qualified' AND destination = 'QualifiedLead') OR (stage = 'converted' AND destination = 'Purchase')))
    OR (source IN ('google_lead_form', 'website_form') AND stage IN ('qualified', 'converted')
      AND destination ~ '^[1-9][0-9]{0,19}$')
  );

CREATE OR REPLACE FUNCTION private.enqueue_conversion_feedback(
  p_lead public.leads, p_stage public.lead_status, p_time timestamptz, p_automatic boolean
)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_rule public.conversion_feedback_rules%ROWTYPE;
  v_event_id uuid;
  v_ids jsonb;
  v_reason text;
  v_click text;
  v_prior record;
BEGIN
  SELECT * INTO v_rule FROM public.conversion_feedback_rules
  WHERE account_id = p_lead.account_id AND source = p_lead.source AND stage = p_stage;
  IF NOT FOUND OR v_rule.delivery = 'off' OR (p_automatic AND v_rule.delivery <> 'automatic') THEN RETURN NULL; END IF;
  IF p_lead.source IN ('meta_instant_form','whatsapp','instagram_dm','messenger')
      AND split_part(p_lead.meta_event_key, ':', 1) IS DISTINCT FROM p_lead.source THEN RETURN NULL; END IF;
  IF p_lead.source IN ('google_lead_form','website_form')
      AND split_part(p_lead.source_event_key, ':', 1) IS DISTINCT FROM p_lead.source THEN RETURN NULL; END IF;

  IF p_lead.source = 'meta_instant_form' AND p_stage = 'converted' THEN
    -- Converted follows its Qualified event in the same mode.
    FOR v_prior IN
      SELECT rule.stage, min(history.changed_at) AS happened
      FROM public.conversion_feedback_rules AS rule
      JOIN public.lead_status_history AS history ON history.lead_id = p_lead.id AND history.status = rule.stage
      WHERE rule.account_id = p_lead.account_id AND rule.source = p_lead.source
        AND rule.test_mode = v_rule.test_mode AND rule.delivery = 'automatic'
        AND p_stage = 'converted' AND rule.stage = 'qualified'
      GROUP BY rule.stage
    LOOP
      PERFORM private.enqueue_conversion_feedback(p_lead, v_prior.stage, v_prior.happened, true);
    END LOOP;
  END IF;

  CASE p_lead.source
    WHEN 'meta_instant_form' THEN
      v_ids := jsonb_strip_nulls(jsonb_build_object('lead_id', p_lead.attribution ->> 'external_lead_id',
        'provider_created_at', p_lead.attribution ->> 'provider_created_at'));
      IF coalesce(v_ids ->> 'lead_id', '') !~ '^[0-9]{1,40}$' THEN v_reason := 'missing_meta_lead_id'; END IF;
    WHEN 'whatsapp' THEN
      v_ids := jsonb_build_object('ctwa_clid', p_lead.attribution ->> 'ctwa_clid',
        'whatsapp_business_account_id', p_lead.attribution ->> 'whatsapp_business_account_id');
      IF coalesce(v_ids ->> 'ctwa_clid', '') = '' OR coalesce(v_ids ->> 'whatsapp_business_account_id', '') !~ '^[0-9]{1,40}$'
        OR p_lead.meta_event_key <> 'whatsapp:click:' || (v_ids ->> 'ctwa_clid') THEN
        v_reason := 'missing_whatsapp_identifiers';
      END IF;
    WHEN 'instagram_dm', 'messenger' THEN
      v_ids := jsonb_build_object('account_id', split_part(p_lead.meta_event_key, ':', 2),
        'sender_id', split_part(p_lead.meta_event_key, ':', 3));
      IF coalesce(v_ids ->> 'account_id', '') !~ '^[0-9]{1,40}$' OR coalesce(v_ids ->> 'sender_id', '') !~ '^[0-9]{1,40}$' THEN
        v_reason := 'missing_messaging_identifiers';
      END IF;
    WHEN 'website_form', 'google_lead_form' THEN
      v_ids := '{}'::jsonb;
      FOREACH v_click IN ARRAY ARRAY['gclid','gbraid','wbraid'] LOOP
        IF coalesce(p_lead.attribution ->> v_click, '') <> '' THEN
          v_ids := jsonb_build_object(v_click, p_lead.attribution ->> v_click);
          EXIT;
        END IF;
      END LOOP;
      IF p_lead.ads_platform IS DISTINCT FROM 'google' OR v_ids = '{}'::jsonb THEN
        v_reason := 'missing_google_click_id';
      ELSIF p_lead.source = 'google_lead_form' AND coalesce(p_lead.attribution ->> 'external_lead_id', '') <> '' THEN
        v_ids := v_ids || jsonb_build_object('leadId', p_lead.attribution ->> 'external_lead_id');
      END IF;
    ELSE RETURN NULL;
  END CASE;

  -- Meta reports a messaging conversion as a Purchase, which needs the amount and its currency.
  -- The amount is captured when the lead is marked Converted, so retries resend the same event.
  IF p_lead.source IN ('whatsapp','instagram_dm','messenger') AND p_stage = 'converted' AND v_reason IS NULL THEN
    IF coalesce(p_lead.deal_value, 0) <= 0 THEN
      v_reason := 'missing_purchase_value';
    ELSE
      v_ids := v_ids || jsonb_build_object('value', p_lead.deal_value::text,
        'currency', coalesce(p_lead.deal_currency,
          (SELECT account.default_currency FROM public.accounts AS account WHERE account.id = p_lead.account_id), 'USD'));
    END IF;
  END IF;

  INSERT INTO public.conversion_feedback_events
    (account_id, lead_id, source, stage, destination, test_mode, event_time, identifiers, state, reason)
  VALUES (p_lead.account_id, p_lead.id, p_lead.source, p_stage, v_rule.destination, v_rule.test_mode, p_time,
    v_ids, CASE WHEN v_reason IS NULL THEN 'pending' ELSE 'skipped' END, v_reason)
  ON CONFLICT (account_id, lead_id, source, stage, test_mode) DO UPDATE
    SET identifiers = EXCLUDED.identifiers, state = 'pending', reason = NULL, destination = EXCLUDED.destination,
      available_at = now()
    WHERE conversion_feedback_events.state = 'skipped' AND conversion_feedback_events.attempts = 0
      AND EXCLUDED.state = 'pending'
  RETURNING id INTO v_event_id;
  RETURN coalesce(v_event_id, (SELECT id FROM public.conversion_feedback_events
    WHERE account_id = p_lead.account_id AND lead_id = p_lead.id AND source = p_lead.source
      AND stage = p_stage AND test_mode = v_rule.test_mode));
END;
$$;

-- A converted lead that was waiting for its amount is queued as soon as the amount is saved.
CREATE FUNCTION private.queue_feedback_on_deal_value()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_converted_at timestamptz;
BEGIN
  IF NEW.status <> 'converted' OR NEW.source NOT IN ('whatsapp', 'instagram_dm', 'messenger')
     OR coalesce(NEW.deal_value, 0) <= 0 THEN RETURN NEW; END IF;
  SELECT min(changed_at) INTO v_converted_at FROM public.lead_status_history
  WHERE lead_id = NEW.id AND status = 'converted';
  IF v_converted_at IS NOT NULL THEN
    -- Only revives an event skipped for the missing amount. A sent Purchase is never sent twice.
    PERFORM private.enqueue_conversion_feedback(NEW, 'converted', v_converted_at, true);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER queue_feedback_on_deal_value
  AFTER UPDATE OF deal_value, deal_currency ON public.leads
  FOR EACH ROW WHEN (NEW.deal_value IS DISTINCT FROM OLD.deal_value OR NEW.deal_currency IS DISTINCT FROM OLD.deal_currency)
  EXECUTE FUNCTION private.queue_feedback_on_deal_value();

REVOKE ALL ON FUNCTION private.queue_feedback_on_deal_value() FROM PUBLIC, anon, authenticated;
