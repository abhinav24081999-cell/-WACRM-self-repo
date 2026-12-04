-- Qualified and Converted go to Meta as live events as soon as a dataset is connected
-- (docs/conversion-feedback.md). One switch, "Send to Meta", pauses delivery; it starts on.
-- A Test Events code on a channel sends that channel's events as tests until the code is removed,
-- so rules no longer carry their own test mode.
ALTER TABLE public.meta_lead_integrations ALTER COLUMN live_enabled SET DEFAULT true;
UPDATE public.meta_lead_integrations SET live_enabled = true WHERE NOT live_enabled;

ALTER TABLE public.conversion_feedback_rules ALTER COLUMN test_mode SET DEFAULT false;
UPDATE public.conversion_feedback_rules SET test_mode = false WHERE test_mode;

-- Events still waiting under a test rule follow their rule to live, unless the same lead and stage
-- already has a live event.
UPDATE public.conversion_feedback_events AS event SET test_mode = false
WHERE event.test_mode AND event.state IN ('pending', 'retrying', 'skipped')
  AND NOT EXISTS (
    SELECT 1 FROM public.conversion_feedback_events AS live
    WHERE live.account_id = event.account_id AND live.lead_id = event.lead_id AND live.source = event.source
      AND live.stage = event.stage AND NOT live.test_mode);
