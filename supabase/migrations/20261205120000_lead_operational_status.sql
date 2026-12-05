-- Preserve the lifecycle stage when a lead is temporarily busy or needs follow-up.
ALTER TABLE public.leads
  ADD COLUMN operational_status text CHECK (
    operational_status IN ('busy', 'no_response', 'follow_up')
  );

ALTER TABLE public.lead_status_history
  ADD COLUMN is_operational boolean NOT NULL DEFAULT false,
  ADD COLUMN previous_operational_status text,
  ADD COLUMN operational_status text;

GRANT INSERT (operational_status), UPDATE (operational_status) ON public.leads TO authenticated;

-- Existing history remains readable. Restoring the last known stage is data
-- repair and must not enqueue CAPI events or create a synthetic audit entry.
ALTER TABLE public.leads DISABLE TRIGGER record_lead_status_change;
UPDATE public.leads AS lead
SET operational_status = lead.status::text,
    status = coalesce((
      SELECT history.status
      FROM public.lead_status_history AS history
      WHERE history.lead_id = lead.id
        AND history.status NOT IN ('busy', 'no_response')
      ORDER BY history.id DESC
      LIMIT 1
    ), 'new'::public.lead_status)
WHERE lead.status IN ('busy', 'no_response');
ALTER TABLE public.leads ENABLE TRIGGER record_lead_status_change;

-- Accept legacy clients that still write operational statuses to status.
CREATE FUNCTION private.normalize_lead_operational_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('busy', 'no_response') THEN
    NEW.operational_status := NEW.status::text;
    NEW.status := CASE WHEN TG_OP = 'INSERT' THEN 'new'::public.lead_status ELSE OLD.status END;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.normalize_lead_operational_status() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER normalize_lead_operational_status
  BEFORE INSERT OR UPDATE OF status ON public.leads
  FOR EACH ROW EXECUTE FUNCTION private.normalize_lead_operational_status();

-- Carry both kinds of changes in the existing audit timeline.
CREATE OR REPLACE FUNCTION public.record_lead_status_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  actor_name text;
  previous_stage public.lead_status;
  previous_operational text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    previous_stage := OLD.status;
    previous_operational := OLD.operational_status;
  END IF;
  IF previous_stage IS NOT DISTINCT FROM NEW.status
    AND previous_operational IS NOT DISTINCT FROM NEW.operational_status THEN
    RETURN NEW;
  END IF;

  SELECT full_name INTO actor_name FROM public.profiles WHERE user_id = actor;

  IF previous_stage IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.lead_status_history (lead_id, previous_status, status, changed_by, changed_by_name)
    VALUES (NEW.id, previous_stage, NEW.status, actor, actor_name);
  END IF;

  IF previous_operational IS DISTINCT FROM NEW.operational_status THEN
    INSERT INTO public.lead_status_history (
      lead_id, status, changed_by, changed_by_name,
      is_operational, previous_operational_status, operational_status
    ) VALUES (NEW.id, NEW.status, actor, actor_name, true, previous_operational, NEW.operational_status);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER record_lead_status_change ON public.leads;
CREATE TRIGGER record_lead_status_change
  AFTER INSERT OR UPDATE OF status, operational_status ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.record_lead_status_change();

DROP TRIGGER queue_feedback_on_status_change ON public.lead_status_history;
CREATE TRIGGER queue_feedback_on_status_change
  AFTER INSERT ON public.lead_status_history
  FOR EACH ROW WHEN (NOT NEW.is_operational)
  EXECUTE FUNCTION private.queue_feedback_on_status_change();

-- Keep saved operational filters working in Ads Performance.
CREATE OR REPLACE FUNCTION public.ads_performance_rollup(
  p_account_id uuid, p_from date, p_to date, p_platform text, p_level text,
  p_source text DEFAULT NULL, p_status text DEFAULT NULL, p_tag uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  result jsonb;
BEGIN
  IF NOT public.is_account_member(p_account_id, 'admin') THEN
    RAISE EXCEPTION 'Workspace admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_to < p_from OR p_to - p_from > 90 OR p_level NOT IN ('campaign','ad_group','ad')
    OR p_platform NOT IN ('meta','google','all') THEN
    RAISE EXCEPTION 'Invalid report filters' USING ERRCODE = '22023';
  END IF;

  WITH cohort AS (
    SELECT lead.id, lead.status, lead.ads_platform, lead.attribution,
      CASE p_level WHEN 'campaign' THEN lead.attribution ->> 'campaign_id'
        WHEN 'ad_group' THEN lead.attribution ->> 'ad_group_id' ELSE lead.attribution ->> 'ad_id' END AS entity_id,
      CASE p_level WHEN 'campaign' THEN lead.attribution ->> 'campaign_name'
        WHEN 'ad_group' THEN lead.attribution ->> 'ad_group_name' ELSE lead.attribution ->> 'ad_name' END AS entity_name
    FROM public.leads AS lead
    WHERE lead.account_id = p_account_id AND lead.created_at >= p_from::timestamp AT TIME ZONE 'Asia/Kolkata'
      AND lead.created_at < (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
      AND (p_platform = 'all' OR lead.ads_platform = p_platform)
      AND (p_source IS NULL OR lead.source = p_source)
      AND (p_status IS NULL OR CASE
        WHEN p_status IN ('busy', 'no_response', 'follow_up') THEN lead.operational_status = p_status
        ELSE lead.status::text = p_status
      END)
      AND (p_tag IS NULL OR EXISTS (
        SELECT 1 FROM public.contact_tags AS assigned JOIN public.tags AS tag ON tag.id = assigned.tag_id
        WHERE assigned.contact_id = lead.contact_id AND tag.account_id = p_account_id AND tag.id = p_tag
      ))
  ), grouped AS (
    SELECT coalesce(ads_platform, 'unattributed') AS platform, nullif(entity_id, '') AS entity_id,
      max(nullif(entity_name, '')) AS name,
      CASE WHEN p_level <> 'campaign' AND nullif(entity_id, '') IS NOT NULL THEN max(attribution ->> 'campaign_id') END AS campaign_id,
      CASE WHEN p_level = 'ad' AND nullif(entity_id, '') IS NOT NULL THEN max(attribution ->> 'ad_group_id') END AS ad_group_id,
      count(*) AS leads,
      count(*) FILTER (WHERE status IN ('qualified','converted') OR (status = 'completed' AND EXISTS (
        SELECT 1 FROM public.lead_status_history AS stage WHERE stage.lead_id = cohort.id AND stage.status IN ('qualified','converted')
      ))) AS qualified,
      count(*) FILTER (WHERE status = 'junk') AS junk,
      count(*) FILTER (WHERE status = 'converted' OR (status = 'completed' AND EXISTS (
        SELECT 1 FROM public.lead_status_history AS stage WHERE stage.lead_id = cohort.id AND stage.status = 'converted'
      ))) AS converted
    FROM cohort GROUP BY ads_platform, nullif(entity_id, '')
  )
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(grouped) ORDER BY leads DESC, platform, entity_id) FROM grouped), '[]'::jsonb),
    'tags', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name)
      FROM public.tags WHERE account_id = p_account_id), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END;
$$;
