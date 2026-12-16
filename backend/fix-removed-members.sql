-- Run this once in the InsForge SQL editor.
-- It adds the table that blocks a removed member from signing in.
-- His products, bills and other data are not touched.

CREATE TABLE IF NOT EXISTS removed_members (
  email      TEXT PRIMARY KEY,
  removed_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.removed_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.removed_members FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS removed_members_backend_policy ON public.removed_members;
CREATE POLICY removed_members_backend_policy ON public.removed_members
  FOR ALL
  USING ((select current_setting('app.bypass_rls', true)) = 'on')
  WITH CHECK ((select current_setting('app.bypass_rls', true)) = 'on');

-- Check the result.
SELECT * FROM removed_members ORDER BY removed_at DESC LIMIT 20;
