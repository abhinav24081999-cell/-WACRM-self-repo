-- The platform admin's client list shows each workspace's Meta connection health, access state and
-- plan end date, and can be narrowed to clients whose Meta connection needs attention or whose plan
-- ends within 7 days (manual billing follow-up).
DROP FUNCTION public.platform_admin_snapshot(text, integer);

CREATE FUNCTION public.platform_admin_snapshot(p_search text, p_offset integer, p_filter text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH matched_workspaces AS MATERIALIZED (
    SELECT a.id, a.name, a.created_at, owner.email AS owner_email
    FROM public.accounts a
    LEFT JOIN public.profiles owner ON owner.user_id = a.owner_user_id
    WHERE (COALESCE(p_search, '') = ''
      OR strpos(lower(a.name), lower(p_search)) > 0
      OR strpos(lower(owner.email), lower(p_search)) > 0)
      AND (p_filter IS NULL
        OR (p_filter = 'attention' AND EXISTS (
          SELECT 1 FROM public.meta_lead_integrations m
          WHERE m.account_id = a.id AND m.health_status IN ('warning', 'error')))
        OR (p_filter = 'expiring' AND EXISTS (
          SELECT 1 FROM public.workspace_subscriptions s
          WHERE s.account_id = a.id AND NOT s.suspended
            AND s.ends_on BETWEEN private.commercial_today() AND private.commercial_today() + 7)))
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT 26 OFFSET greatest(p_offset, 0)
  ),
  workspace_page AS (
    SELECT w.*,
      (SELECT count(*) FROM public.profiles p WHERE p.account_id = w.id) AS members,
      (SELECT count(*) FROM public.contacts c WHERE c.account_id = w.id) AS contacts,
      (SELECT count(*) FROM public.whatsapp_config wc WHERE wc.account_id = w.id AND wc.status = 'connected') AS whatsapp,
      private.workspace_access_state(w.id) AS access_state,
      (SELECT s.ends_on FROM public.workspace_subscriptions s WHERE s.account_id = w.id) AS ends_on,
      m.app_id IS NOT NULL AS meta_app,
      m.health_status AS meta_status,
      m.health_error AS meta_problems,
      m.health_checked_at AS meta_checked_at,
      (SELECT array_agg(sc.channel ORDER BY sc.channel) FROM public.social_connections sc WHERE sc.account_id = w.id) AS social
    FROM matched_workspaces w
    LEFT JOIN public.meta_lead_integrations m ON m.account_id = w.id
    ORDER BY w.created_at DESC, w.id DESC
    LIMIT 25
  ),
  recent_activity AS (
    (
      SELECT log.user_id AS id, log.created_at, log.actor_user_id, 'created' AS kind,
        account.name AS workspace_name, NULL::text AS old_name
      FROM public.platform_user_provisioning_log log
      LEFT JOIN public.accounts account ON account.id = log.account_id
      ORDER BY log.created_at DESC, log.user_id DESC
      LIMIT 8
    )
    UNION ALL
    (
      SELECT log.id, log.created_at, log.actor_user_id, 'renamed', log.new_name, log.old_name
      FROM public.platform_workspace_rename_log log
      ORDER BY log.created_at DESC, log.id DESC
      LIMIT 8
    )
    ORDER BY created_at DESC, id DESC
    LIMIT 8
  )
  SELECT jsonb_build_object(
    'totals', jsonb_build_object(
      'workspaces', (SELECT count(*) FROM public.accounts),
      'team', (SELECT count(*) FROM public.profiles WHERE account_role IN ('admin', 'agent')),
      'contacts', (SELECT count(*) FROM public.contacts),
      'whatsapp', (SELECT count(*) FROM public.whatsapp_config WHERE status = 'connected'),
      'attention', (SELECT count(*) FROM public.meta_lead_integrations WHERE health_status IN ('warning', 'error')),
      'expiring', (SELECT count(*) FROM public.workspace_subscriptions
        WHERE NOT suspended AND ends_on BETWEEN private.commercial_today() AND private.commercial_today() + 7)
    ),
    'has_more', (SELECT count(*) > 25 FROM matched_workspaces),
    'workspaces', COALESCE((
      SELECT jsonb_agg(to_jsonb(w) ORDER BY w.created_at DESC, w.id DESC) FROM workspace_page w
    ), '[]'::jsonb),
    'activity', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', event.id, 'created_at', event.created_at, 'kind', event.kind,
        'workspace_name', event.workspace_name, 'old_name', event.old_name,
        'actor', COALESCE(NULLIF(actor.full_name, ''), actor.email)
      ) ORDER BY event.created_at DESC, event.id DESC)
      FROM recent_activity event
      LEFT JOIN public.profiles actor ON actor.user_id = event.actor_user_id
    ), '[]'::jsonb)
  );
$$;

REVOKE EXECUTE ON FUNCTION public.platform_admin_snapshot(text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_admin_snapshot(text, integer, text) TO service_role;
