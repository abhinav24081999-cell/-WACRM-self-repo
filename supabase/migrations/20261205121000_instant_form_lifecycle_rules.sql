ALTER TABLE public.conversion_feedback_rules
  DROP CONSTRAINT conversion_feedback_rules_source_stage_check,
  ADD CONSTRAINT conversion_feedback_rules_source_stage_check CHECK (
    (source = 'meta_instant_form'
      AND stage IN ('new', 'interested', 'qualified', 'in_process', 'converted', 'junk', 'not_interested')
      AND destination ~ '^[A-Za-z][A-Za-z0-9_ ]{0,79}$')
    OR (source IN ('whatsapp', 'instagram_dm', 'messenger') AND (
      (stage = 'qualified' AND destination = 'QualifiedLead') OR (stage = 'converted' AND destination = 'Purchase')))
    OR (source IN ('google_lead_form', 'website_form') AND stage IN ('qualified', 'converted')
      AND destination ~ '^[1-9][0-9]{0,19}$')
  );

INSERT INTO public.conversion_feedback_rules (account_id, source, stage, destination, delivery, test_mode)
SELECT integration.account_id, 'meta_instant_form', rule.stage::public.lead_status, rule.destination, 'automatic', false
FROM public.meta_lead_integrations AS integration
CROSS JOIN (VALUES
  ('new', 'Lead'), ('interested', 'Interested'), ('qualified', 'Qualified Lead'),
  ('in_process', 'InProcess'), ('converted', 'Converted'),
  ('junk', 'JunkLead'), ('not_interested', 'NotInterested')
) AS rule(stage, destination)
WHERE integration.crm_dataset_id IS NOT NULL AND integration.crm_access_token IS NOT NULL
ON CONFLICT (account_id, source, stage) DO NOTHING;

CREATE OR REPLACE FUNCTION private.queue_feedback_on_status_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_time timestamptz := NEW.changed_at;
BEGIN
  IF NEW.status NOT IN ('new', 'interested', 'qualified', 'in_process', 'converted', 'junk', 'not_interested') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO STRICT v_lead FROM public.leads WHERE id = NEW.lead_id;
  IF v_lead.source = 'meta_instant_form' AND NEW.status = 'new' THEN
    IF NEW.previous_status IS NOT NULL THEN RETURN NEW; END IF;
    -- Imported submissions keep their original timestamp and must fit Meta's event window.
    BEGIN
      v_time := (v_lead.attribution ->> 'provider_created_at')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RETURN NEW;
    END;
    IF v_time IS NULL OR v_time < now() - interval '7 days' OR v_time > NEW.changed_at THEN RETURN NEW; END IF;
  END IF;

  PERFORM private.enqueue_conversion_feedback(v_lead, NEW.status, v_time, true);
  RETURN NEW;
END;
$$;
