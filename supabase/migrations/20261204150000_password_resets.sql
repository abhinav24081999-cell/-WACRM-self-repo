-- Admins reset passwords; people do not reset their own (docs/password-resets.md).
-- The log records who reset whose password. The password itself is never stored.
CREATE TABLE public.password_reset_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Like the other platform audit logs, the workspace is kept as a plain id so the record outlives it.
  account_id uuid,
  actor_kind text NOT NULL CHECK (actor_kind IN ('platform', 'workspace_owner')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX password_reset_log_target_idx ON public.password_reset_log (target_user_id, created_at DESC);

ALTER TABLE public.password_reset_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.password_reset_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.password_reset_log TO service_role;

-- Signs a user out everywhere after their password is reset. Refresh tokens go with their sessions.
CREATE FUNCTION public.revoke_user_sessions(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;
