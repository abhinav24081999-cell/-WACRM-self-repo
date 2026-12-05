-- Keep existing event IDs and attempts while pinning delivery to a real CRM transition.
-- Non-Meta providers retain their original per-stage deduplication.
ALTER TABLE public.conversion_feedback_events
  ADD COLUMN transition_id bigint NOT NULL DEFAULT 0;

UPDATE public.conversion_feedback_events AS event
SET transition_id = coalesce((
  SELECT history.id
  FROM public.lead_status_history AS history
  WHERE history.lead_id = event.lead_id AND history.status = event.stage AND NOT history.is_operational
  ORDER BY abs(extract(epoch FROM (history.changed_at - event.event_time))), history.id
  LIMIT 1
), 0)
WHERE event.source IN ('meta_instant_form', 'whatsapp', 'instagram_dm', 'messenger');

ALTER TABLE public.conversion_feedback_events
  DROP CONSTRAINT conversion_feedback_events_account_id_lead_id_source_stage__key,
  ADD CONSTRAINT conversion_feedback_event_transition_key
    UNIQUE (account_id, lead_id, source, stage, test_mode, transition_id);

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
  v_transition_id bigint := 0;
BEGIN
  SELECT * INTO v_rule FROM public.conversion_feedback_rules
  WHERE account_id = p_lead.account_id AND source = p_lead.source AND stage = p_stage;
  IF NOT FOUND OR v_rule.delivery = 'off' OR (p_automatic AND v_rule.delivery <> 'automatic') THEN RETURN NULL; END IF;
  IF p_lead.source IN ('meta_instant_form','whatsapp','instagram_dm','messenger')
      AND split_part(p_lead.meta_event_key, ':', 1) IS DISTINCT FROM p_lead.source THEN RETURN NULL; END IF;
  IF p_lead.source IN ('google_lead_form','website_form')
      AND split_part(p_lead.source_event_key, ':', 1) IS DISTINCT FROM p_lead.source THEN RETURN NULL; END IF;

  IF p_lead.source IN ('meta_instant_form', 'whatsapp', 'instagram_dm', 'messenger') THEN
    SELECT history.id INTO v_transition_id
    FROM public.lead_status_history AS history
    WHERE history.lead_id = p_lead.id AND history.status = p_stage AND NOT history.is_operational
      AND (history.changed_at = p_time OR (p_lead.source = 'meta_instant_form' AND p_stage = 'new'
        AND history.previous_status IS NULL))
    ORDER BY history.id DESC LIMIT 1;
    IF v_transition_id IS NULL THEN RETURN NULL; END IF;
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
    (account_id, lead_id, source, stage, destination, test_mode, event_time, identifiers, state, reason, transition_id)
  VALUES (p_lead.account_id, p_lead.id, p_lead.source, p_stage, v_rule.destination, v_rule.test_mode, p_time,
    v_ids, CASE WHEN v_reason IS NULL THEN 'pending' ELSE 'skipped' END, v_reason, v_transition_id)
  ON CONFLICT (account_id, lead_id, source, stage, test_mode, transition_id) DO UPDATE
    SET identifiers = EXCLUDED.identifiers, state = 'pending', reason = NULL, destination = EXCLUDED.destination,
      available_at = now()
    WHERE conversion_feedback_events.state = 'skipped' AND conversion_feedback_events.attempts = 0
      AND EXCLUDED.state = 'pending'
  RETURNING id INTO v_event_id;
  RETURN coalesce(v_event_id, (SELECT id FROM public.conversion_feedback_events
    WHERE account_id = p_lead.account_id AND lead_id = p_lead.id AND source = p_lead.source
      AND stage = p_stage AND test_mode = v_rule.test_mode AND transition_id = v_transition_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.request_conversion_feedback(p_account_id uuid, p_lead_id uuid, p_stage public.lead_status, p_allow_live boolean)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_time timestamptz;
BEGIN
  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id AND account_id = p_account_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.conversion_feedback_rules
  WHERE account_id = p_account_id AND source = v_lead.source AND stage = p_stage AND (test_mode OR p_allow_live)
  FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT max(changed_at) INTO v_time FROM public.lead_status_history WHERE lead_id = p_lead_id AND status = p_stage AND NOT is_operational;
  IF v_time IS NULL THEN RETURN NULL; END IF;
  RETURN private.enqueue_conversion_feedback(v_lead, p_stage, v_time, false);
END;
$$;

CREATE OR REPLACE FUNCTION private.queue_feedback_on_deal_value()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_converted_at timestamptz;
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status OR NEW.status <> 'converted' OR NEW.source NOT IN ('whatsapp', 'instagram_dm', 'messenger')
     OR coalesce(NEW.deal_value, 0) <= 0 THEN RETURN NEW; END IF;
  SELECT max(changed_at) INTO v_converted_at FROM public.lead_status_history
  WHERE lead_id = NEW.id AND status = 'converted' AND NOT is_operational;
  IF v_converted_at IS NOT NULL THEN
    -- Only revives an event skipped for the missing amount. A sent Purchase is never sent twice.
    PERFORM private.enqueue_conversion_feedback(NEW, 'converted', v_converted_at, true);
  END IF;
  RETURN NEW;
END;
$$;
