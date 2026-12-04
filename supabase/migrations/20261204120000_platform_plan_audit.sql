-- Plan changes join the commercial audit trail: assigning or removing a client's plan is logged per
-- workspace, and edits to the plan catalog are logged in their own table (a plan is not one workspace).

ALTER TABLE public.workspace_commercial_audit DROP CONSTRAINT workspace_commercial_audit_action_check;
ALTER TABLE public.workspace_commercial_audit ADD CONSTRAINT workspace_commercial_audit_action_check
  CHECK (action IN ('subscription_saved','payment_recorded','payment_voided','plan_assigned','plan_removed'));

CREATE OR REPLACE FUNCTION public.platform_assign_workspace_plan(
  p_account_id uuid, p_plan_id uuid, p_actor_id uuid,
  p_max_contacts integer, p_max_team integer, p_max_whatsapp integer, p_features text[]
)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_owner uuid;
  v_archived_at timestamptz;
  v_plan_name text;
  v_before public.workspace_plan_settings;
BEGIN
  SELECT owner_user_id INTO v_owner FROM public.accounts WHERE id = p_account_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'workspace_missing'; END IF;
  SELECT * INTO v_before FROM public.workspace_plan_settings WHERE account_id = p_account_id;
  IF p_plan_id IS NULL THEN
    DELETE FROM public.workspace_plan_settings WHERE account_id = p_account_id;
    IF FOUND THEN
      INSERT INTO public.workspace_commercial_audit (account_id, actor_id, action, change)
      VALUES (p_account_id, p_actor_id, 'plan_removed', jsonb_build_object('before', to_jsonb(v_before) - 'account_id'));
    END IF;
    RETURN 'saved';
  END IF;
  IF v_owner = p_actor_id THEN RETURN 'platform_owner'; END IF;
  SELECT archived_at, name INTO v_archived_at, v_plan_name FROM public.platform_plans WHERE id = p_plan_id FOR SHARE;
  IF NOT FOUND THEN RETURN 'plan_unavailable'; END IF;
  IF v_archived_at IS NOT NULL AND v_before.plan_id IS DISTINCT FROM p_plan_id THEN
    RETURN 'plan_unavailable';
  END IF;
  INSERT INTO public.workspace_plan_settings (account_id, plan_id, max_contacts, max_team, max_whatsapp, features)
  VALUES (p_account_id, p_plan_id, p_max_contacts, p_max_team, p_max_whatsapp, p_features)
  ON CONFLICT (account_id) DO UPDATE SET
    plan_id = EXCLUDED.plan_id, max_contacts = EXCLUDED.max_contacts, max_team = EXCLUDED.max_team,
    max_whatsapp = EXCLUDED.max_whatsapp, features = EXCLUDED.features;
  INSERT INTO public.workspace_commercial_audit (account_id, actor_id, action, change)
  VALUES (p_account_id, p_actor_id, 'plan_assigned', jsonb_build_object(
    'before', CASE WHEN v_before.account_id IS NULL THEN NULL ELSE to_jsonb(v_before) - 'account_id' END,
    'after', jsonb_build_object('plan_id', p_plan_id, 'plan_name', v_plan_name, 'max_contacts', p_max_contacts,
      'max_team', p_max_team, 'max_whatsapp', p_max_whatsapp, 'features', to_jsonb(p_features))));
  RETURN 'saved';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.platform_assign_workspace_plan(uuid, uuid, uuid, integer, integer, integer, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_assign_workspace_plan(uuid, uuid, uuid, integer, integer, integer, text[])
  TO service_role;

-- plan_id has no foreign key so the history survives deleting an archived plan.
CREATE TABLE public.platform_plan_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  plan_name text NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('created','updated','archived','restored','deleted')),
  change jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_plan_audit_recent ON public.platform_plan_audit(created_at DESC);
ALTER TABLE public.platform_plan_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_plan_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.platform_plan_audit TO service_role;
