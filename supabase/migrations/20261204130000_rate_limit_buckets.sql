-- Rate limit counters shared by every app instance. With several serverless instances an in-memory
-- counter only limits one of them; this table makes each budget hold across the whole deployment.
-- UNLOGGED: counters are short-lived, so losing them in a database crash is harmless and writes stay cheap.

CREATE UNLOGGED TABLE public.rate_limit_buckets (
  key text PRIMARY KEY CHECK (char_length(key) <= 200),
  count integer NOT NULL,
  reset_at timestamptz NOT NULL
);
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_buckets FROM PUBLIC, anon, authenticated, service_role;

-- One fixed-window hit: starts a new window when the old one has ended, otherwise counts this request.
CREATE FUNCTION public.rate_limit_hit(p_key text, p_limit integer, p_window_ms integer)
RETURNS TABLE (allowed boolean, remaining integer, reset_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_count integer;
  v_reset timestamptz;
BEGIN
  INSERT INTO public.rate_limit_buckets AS b (key, count, reset_at)
  VALUES (p_key, 1, now() + make_interval(secs => p_window_ms / 1000.0))
  ON CONFLICT (key) DO UPDATE SET
    count = CASE WHEN b.reset_at <= now() THEN 1 ELSE b.count + 1 END,
    reset_at = CASE WHEN b.reset_at <= now() THEN EXCLUDED.reset_at ELSE b.reset_at END
  RETURNING b.count, b.reset_at INTO v_count, v_reset;

  -- Occasional cleanup instead of a scheduled job.
  IF random() < 0.001 THEN
    DELETE FROM public.rate_limit_buckets WHERE public.rate_limit_buckets.reset_at < now() - interval '1 hour';
  END IF;

  RETURN QUERY SELECT v_count <= p_limit, greatest(p_limit - v_count, 0), v_reset;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer) TO service_role;
