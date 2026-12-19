-- Turn on Row Level Security for public.workflow_outbox.
-- The advisor flagged this table as publicly readable through PostgREST.
-- Run this once in the InsForge SQL editor.

CREATE TABLE IF NOT EXISTS public.workflow_outbox (
  id SERIAL PRIMARY KEY,
  dedup_key VARCHAR(180) UNIQUE NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  user_id TEXT NOT NULL,
  quote_id INT,
  run_id INT,
  payload JSONB NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  last_error TEXT,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflow_outbox_pending ON public.workflow_outbox (status, next_attempt_at);

-- The policy below filters on user_id.
CREATE INDEX IF NOT EXISTS idx_workflow_outbox_user_id ON public.workflow_outbox (user_id);

ALTER TABLE public.workflow_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_outbox FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_isolation_policy ON public.workflow_outbox;

-- The backend sets app.bypass_rls = 'on' for its own worker queries and
-- app.current_user_id for requests that act for a user. Each call is wrapped
-- in a subquery so it is evaluated once per query, not once per row.
CREATE POLICY user_isolation_policy ON public.workflow_outbox
  FOR ALL
  USING (
    user_id::text = (select current_setting('app.current_user_id', true))
    OR (select current_setting('app.bypass_rls', true)) = 'on'
  );

-- No anonymous access at all.
REVOKE ALL ON public.workflow_outbox FROM anon;

ANALYZE public.workflow_outbox;
