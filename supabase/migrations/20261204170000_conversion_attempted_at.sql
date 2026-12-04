-- When the worker last tried to send an event, whatever Meta answered. The inbox shows it as "Last attempt".
ALTER TABLE public.conversion_feedback_events ADD COLUMN attempted_at timestamptz;
